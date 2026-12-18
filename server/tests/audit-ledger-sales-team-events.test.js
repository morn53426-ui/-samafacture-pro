'use strict';

process.env.DATA_ENCRYPTION_KEY = process.env.DATA_ENCRYPTION_KEY || 'test-only-email-outbox-key-not-for-production-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY = 'test-only-audit-ledger-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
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

let ownerId;
let memberId;
let ownerToken;
let memberToken;
let memberEmail;

before(async () => {
  await setupTestDatabase();
  const passwordHash = await bcrypt.hash('motdepasse123', 10);
  const ownerEmail = emailDeTest('audit-team-owner');
  memberEmail = emailDeTest('audit-team-member');

  const [ownerInsert] = await pool.query(
    `INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status)
     VALUES (?, ?, ?, ?, 'gratuit', 'not_started')`,
    ['Propriétaire audit équipe', ownerEmail, passwordHash, 'Entreprise audit équipe']
  );
  ownerId = Number(ownerInsert.insertId);
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [ownerId]);

  const [memberInsert] = await pool.query(
    `INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status)
     VALUES (?, ?, ?, ?, 'gratuit', 'not_started')`,
    ['Membre audit équipe', memberEmail, passwordHash, 'Compte membre audit équipe']
  );
  memberId = Number(memberInsert.insertId);

  const [ownerLogin, memberLogin] = await Promise.all([
    request(app).post('/api/auth/login').send({ email: ownerEmail, password: 'motdepasse123' }),
    request(app).post('/api/auth/login').send({ email: memberEmail, password: 'motdepasse123' })
  ]);
  assert.equal(ownerLogin.status, 200, ownerLogin.text);
  assert.equal(memberLogin.status, 200, memberLogin.text);
  ownerToken = ownerLogin.body.token;
  memberToken = memberLogin.body.token;
});

test('les opérations d’équipe et le cycle d’invitation sont journalisés HMAC atomiquement', async () => {
  const headers = { Authorization: 'Bearer ' + ownerToken };

  const establishment = await request(app)
    .post('/api/pro/establishments')
    .set(headers)
    .send({ nom: 'Etablissement test audit', code: 'AUDIT-EQ-1', email: 'private@example.test', telephone: '+221700000000' });
  assert.equal(establishment.status, 201, establishment.text);

  const role = await request(app)
    .post('/api/pro/team/roles')
    .set(headers)
    .send({ nom: 'Role test audit', permissions: ['team.read', 'clients.read'] });
  assert.equal(role.status, 201, role.text);

  const [memberRow] = await pool.query(
    'INSERT INTO pro_team_members (owner_user_id, member_user_id, role, permissions_json) VALUES (?, ?, ?, ?)',
    [ownerId, memberId, 'employe', JSON.stringify(['clients.read'])]
  );
  const deactivated = await request(app)
    .delete('/api/pro/team/' + memberRow.insertId)
    .set(headers);
  assert.equal(deactivated.status, 200, deactivated.text);

  const invitation = await request(app)
    .post('/api/pro/team/invitations')
    .set(headers)
    .send({ email: memberEmail, role: 'employe' });
  assert.equal(invitation.status, 201, invitation.text);

  const [[invitationOutbox]] = await pool.query(
    "SELECT payload_enc FROM email_outbox WHERE owner_user_id = ? AND entity_type = 'team_invitation' AND entity_id = ? ORDER BY id DESC LIMIT 1",
    [ownerId, invitation.body.id]
  );
  const invitationPayload = decryptEmailPayload(invitationOutbox.payload_enc);
  const inviteToken = new URLSearchParams(new URL(invitationPayload.invitation_url).hash.slice(1)).get('token');
  assert.match(inviteToken || '', /^[a-f0-9]{64}$/i);

  const verificationRequest = await request(app)
    .post('/api/pro/team/invitations/accept')
    .set('Authorization', 'Bearer ' + memberToken)
    .send({ token: inviteToken });
  assert.equal(verificationRequest.status, 202, verificationRequest.text);

  const [[verificationOutbox]] = await pool.query(
    "SELECT payload_enc FROM email_outbox WHERE owner_user_id = ? AND entity_type = 'team_invitation_verification' ORDER BY id DESC LIMIT 1",
    [ownerId]
  );
  const verificationPayload = decryptEmailPayload(verificationOutbox.payload_enc);
  const verificationParts = new URLSearchParams(new URL(verificationPayload.verification_url).hash.slice(1));
  const verificationToken = verificationParts.get('verification_token');
  assert.match(verificationToken || '', /^[a-f0-9]{64}$/i);

  const accepted = await request(app)
    .post('/api/pro/team/invitations/accept/verify')
    .set('Authorization', 'Bearer ' + memberToken)
    .send({ token: inviteToken, verification_token: verificationToken });
  assert.equal(accepted.status, 200, accepted.text);

  const eventTypes = [
    'team.establishment.created',
    'team.role.created',
    'team.member.deactivated',
    'team.invitation.created',
    'team.invitation.verification_requested',
    'team.invitation.accepted'
  ];
  const [events] = await pool.query(
    'SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN (?, ?, ?, ?, ?, ?) ORDER BY chain_sequence',
    [ownerId, ...eventTypes]
  );
  assert.deepEqual(events.map(row => row.event_type), eventTypes);
  assert.equal(Number(events[0].entity_id), Number(establishment.body.id));
  assert.equal(Number(events[1].entity_id), Number(role.body.id));
  assert.equal(Number(events[2].entity_id), Number(memberRow.insertId));
  assert.equal(Number(events[3].entity_id), Number(invitation.body.id));
  assert.equal(Number(events[4].entity_id), Number(invitation.body.id));
  assert.equal(Number(events[5].entity_id), Number(invitation.body.id));

  const metadata = events.map(row => typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json);
  assert.equal(metadata[0].fields_present.includes('email'), true);
  assert.equal(metadata[1].permission_count, 2);
  assert.equal(metadata[2].active, false);
  assert.equal(metadata[3].notification_queued, true);
  assert.equal(metadata[4].notification_queued, true);
  assert.equal(metadata[4].verification_window_minutes, 20);
  assert.equal(metadata[5].invitation_verified, true);

  const serializedMetadata = JSON.stringify(metadata);
  assert.doesNotMatch(serializedMetadata, new RegExp(memberEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  assert.doesNotMatch(serializedMetadata, /verificationToken|inviteToken|secret|token_hash|verification_url/i);

  const integrity = await verifyAuditChain(ownerId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});

test('une erreur HMAC annule la création de rôle sans mutation métier', async () => {
  const previous = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{';
    const response = await request(app)
      .post('/api/pro/team/roles')
      .set('Authorization', 'Bearer ' + ownerToken)
      .send({ nom: 'Role qui doit rollback', permissions: ['team.read'] });
    assert.equal(response.status, 500, response.text);
    const [[count]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_team_roles WHERE user_id = ? AND nom = ?',
      [ownerId, 'Role qui doit rollback']
    );
    assert.equal(Number(count.total), 0);
  } finally {
    if (previous === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previous;
  }
});

after(async () => {
  try {
    if (ownerId && memberId) {
      await pool.query('DELETE FROM pro_team_members WHERE owner_user_id IN (?, ?) OR member_user_id IN (?, ?)', [ownerId, memberId, ownerId, memberId]);
    }
    if (ownerId) await nettoyerUtilisateur(ownerId);
    if (memberId) await nettoyerUtilisateur(memberId);
  } finally {
    await teardownTestEnvironment();
  }
});
