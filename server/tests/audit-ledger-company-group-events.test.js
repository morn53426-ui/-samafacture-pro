'use strict';

process.env.DATA_ENCRYPTION_KEY = process.env.DATA_ENCRYPTION_KEY || 'test-only-company-group-outbox-key-32-bytes-minimum';
process.env.AUDIT_LOG_HMAC_KEY = 'test-only-company-group-audit-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');
const { decryptEmailPayload } = require('../utils/email-outbox-crypto');
const { verifyAuditChain } = require('../utils/audit-ledger');

let groupOwner;
let subsidiaryA;
let subsidiaryB;
let revocationTarget;
let rollbackTarget;
let groupId;

async function registerAccount(prefix, companyName) {
  const email = emailDeTest(prefix);
  const response = await request(app)
    .post('/api/auth/register')
    .send({
      nom: companyName,
      email,
      password: 'motdepasse123',
      entreprise_nom: companyName,
      acceptTerms: true
    });
  assert.equal(response.status, 201, response.text);
  return {
    id: Number(response.body.user.id),
    token: response.body.token,
    email
  };
}

async function extractVerificationToken(payloadEnc) {
  const payload = decryptEmailPayload(payloadEnc);
  const url = new URL(payload.verification_url);
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  return {
    invitationToken: fragment.get('token'),
    verificationToken: fragment.get('verification_token')
  };
}

async function acceptCompanyInvitation(invitationId, token, company) {
  const challenge = await request(app)
    .post('/api/pro/company-group/invitations/accept')
    .set('Authorization', 'Bearer ' + company.token)
    .send({ token });
  assert.equal(challenge.status, 202, challenge.text);
  assert.equal(challenge.body.verification_required, true);

  const [[proof]] = await pool.query(
    'SELECT id FROM pro_company_group_invitation_verifications WHERE invitation_id = ? LIMIT 1',
    [invitationId]
  );
  assert.ok(proof, 'la preuve de vérification doit être créée');

  const [[outbox]] = await pool.query(
    "SELECT payload_enc FROM email_outbox WHERE entity_type = 'company_group_invitation_verification' AND entity_id = ? LIMIT 1",
    [proof.id]
  );
  assert.ok(outbox, 'la preuve doit être placée dans la file email chiffrée');
  const tokens = await extractVerificationToken(outbox.payload_enc);
  assert.match(tokens.verificationToken || '', /^[a-f0-9]{64}$/i);

  const accepted = await request(app)
    .post('/api/pro/company-group/invitations/accept/verify')
    .set('Authorization', 'Bearer ' + company.token)
    .send({
      token: tokens.invitationToken,
      verification_token: tokens.verificationToken
    });
  assert.equal(accepted.status, 200, accepted.text);
  return tokens;
}

before(async () => {
  await setupTestDatabase();
  groupOwner = await registerAccount('audit-company-group-owner', 'Propriétaire groupe audit');
  subsidiaryA = await registerAccount('audit-company-group-a', 'Filiale audit A');
  subsidiaryB = await registerAccount('audit-company-group-b', 'Filiale audit B');
  revocationTarget = await registerAccount('audit-company-group-revoke', 'Filiale audit révocation');
  rollbackTarget = await registerAccount('audit-company-group-rollback', 'Filiale audit rollback');
  await pool.query("UPDATE users SET plan = 'entreprise' WHERE id = ?", [groupOwner.id]);
});

test('le cycle de vie du groupe de sociétés est signé HMAC et atomique', async () => {
  const ownerHeaders = { Authorization: 'Bearer ' + groupOwner.token };
  const created = await request(app)
    .post('/api/pro/company-group')
    .set(ownerHeaders)
    .send({ nom: 'Groupe multi-sociétés test HMAC' });
  assert.equal(created.status, 201, created.text);
  groupId = Number(created.body.id);

  const firstInvitation = await request(app)
    .post('/api/pro/company-group/invitations')
    .set(ownerHeaders)
    .send({ email: subsidiaryA.email });
  assert.equal(firstInvitation.status, 201, firstInvitation.text);
  const firstTokenFromResponse = new URL(firstInvitation.body.invitation_url).searchParams.get('token');
  assert.match(firstTokenFromResponse || '', /^[a-f0-9]{64}$/i);

  const link = await request(app)
    .get('/api/pro/company-group/invitations/' + firstInvitation.body.id + '/link')
    .set(ownerHeaders);
  assert.equal(link.status, 200, link.text);
  assert.match(link.headers['cache-control'] || '', /no-store/i);
  const firstToken = new URL(link.body.invitation_url).searchParams.get('token');
  assert.equal(firstToken, firstTokenFromResponse);

  await pool.query(
    "UPDATE email_outbox SET statut = 'failed', dernier_code_erreur = 'test_failure' WHERE owner_user_id = ? AND entity_type = 'company_group_invitation' AND entity_id = ?",
    [groupOwner.id, firstInvitation.body.id]
  );
  const retried = await request(app)
    .post('/api/pro/company-group/invitations/' + firstInvitation.body.id + '/retry-email')
    .set(ownerHeaders);
  assert.equal(retried.status, 202, retried.text);
  assert.equal(retried.body.email_statut, 'queued');

  const firstTokens = await acceptCompanyInvitation(firstInvitation.body.id, firstToken, subsidiaryA);

  const removed = await request(app)
    .delete('/api/pro/company-group/companies/' + subsidiaryA.id)
    .set(ownerHeaders);
  assert.equal(removed.status, 200, removed.text);

  const secondInvitation = await request(app)
    .post('/api/pro/company-group/invitations')
    .set(ownerHeaders)
    .send({ email: subsidiaryB.email });
  assert.equal(secondInvitation.status, 201, secondInvitation.text);
  const secondToken = new URL(secondInvitation.body.invitation_url).searchParams.get('token');
  const secondTokens = await acceptCompanyInvitation(secondInvitation.body.id, secondToken, subsidiaryB);

  const left = await request(app)
    .delete('/api/pro/company-group/leave')
    .set('Authorization', 'Bearer ' + subsidiaryB.token);
  assert.equal(left.status, 200, left.text);

  const revokedInvitation = await request(app)
    .post('/api/pro/company-group/invitations')
    .set(ownerHeaders)
    .send({ email: revocationTarget.email });
  assert.equal(revokedInvitation.status, 201, revokedInvitation.text);
  const revoked = await request(app)
    .delete('/api/pro/company-group/invitations/' + revokedInvitation.body.id)
    .set(ownerHeaders);
  assert.equal(revoked.status, 200, revoked.text);
  assert.equal(revoked.body.email_annule, true);

  const eventTypes = [
    'company_group.created',
    'company_group.invitation.created',
    'company_group.invitation.link_retrieved',
    'company_group.invitation.notification_requeued',
    'company_group.invitation.verification_requested',
    'company_group.invitation.accepted',
    'company_group.company.removed',
    'company_group.invitation.created',
    'company_group.invitation.verification_requested',
    'company_group.invitation.accepted',
    'company_group.company.left',
    'company_group.invitation.created',
    'company_group.invitation.revoked'
  ];
  const [events] = await pool.query(
    "SELECT event_type, actor_user_id, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type LIKE 'company_group.%' ORDER BY chain_sequence",
    [groupOwner.id]
  );
  assert.deepEqual(events.map(row => row.event_type), eventTypes);

  const metadata = events.map(row =>
    typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json
  );
  assert.equal(metadata[0].primary_company_linked, true);
  assert.equal(metadata[1].notification_queued, true);
  assert.equal(metadata[2].invitation_link_retrieved, true);
  assert.equal(metadata[3].notification_requeued, true);
  assert.equal(metadata[4].verification_window_minutes, 20);
  assert.equal(metadata[5].invitation_verified, true);
  assert.equal(metadata[6].removed_by_group_owner, true);
  assert.equal(metadata[10].left_voluntarily, true);
  assert.equal(metadata[12].invitation_revoked, true);

  assert.equal(Number(events[9].actor_user_id), subsidiaryB.id);
  assert.equal(Number(events[10].actor_user_id), subsidiaryB.id);
  const serializedMetadata = JSON.stringify(metadata);
  for (const sensitiveValue of [
    groupOwner.email, subsidiaryA.email, subsidiaryB.email, revocationTarget.email,
    firstTokens.invitationToken, firstTokens.verificationToken,
    secondTokens.invitationToken, secondTokens.verificationToken
  ]) {
    assert.equal(serializedMetadata.includes(sensitiveValue), false, 'aucune donnée de contact ou aucun jeton ne doit fuiter');
  }
  assert.doesNotMatch(serializedMetadata, /invitation_url|verification_url|token_hash|secret|password/i);

  const integrity = await verifyAuditChain(groupOwner.id);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const [[beforeRollbackInvitations]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_company_group_invitations WHERE group_id = ?',
    [groupId]
  );
  const [[beforeRollbackOutbox]] = await pool.query(
    "SELECT COUNT(*) AS total FROM email_outbox WHERE owner_user_id = ? AND entity_type = 'company_group_invitation'",
    [groupOwner.id]
  );

  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{';
    const failed = await request(app)
      .post('/api/pro/company-group/invitations')
      .set(ownerHeaders)
      .send({ email: rollbackTarget.email });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[afterRollbackInvitations]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_company_group_invitations WHERE group_id = ?',
    [groupId]
  );
  const [[afterRollbackOutbox]] = await pool.query(
    "SELECT COUNT(*) AS total FROM email_outbox WHERE owner_user_id = ? AND entity_type = 'company_group_invitation'",
    [groupOwner.id]
  );
  assert.equal(Number(afterRollbackInvitations.total), Number(beforeRollbackInvitations.total));
  assert.equal(Number(afterRollbackOutbox.total), Number(beforeRollbackOutbox.total));
});

after(async () => {
  try {
    for (const account of [groupOwner, subsidiaryA, subsidiaryB, revocationTarget, rollbackTarget]) {
      if (account?.id) await nettoyerUtilisateur(account.id);
    }
  } finally {
    await teardownTestEnvironment();
  }
});
