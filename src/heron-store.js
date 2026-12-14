import { DatabaseSync } from "node:sqlite";

export function openHeronStore(path) {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      credential_id TEXT NOT NULL UNIQUE,
      public_key BLOB NOT NULL,
      counter INTEGER NOT NULL,
      assurance TEXT,
      expires_at INTEGER,
      subject TEXT UNIQUE,
      attestation TEXT,
      revoked_at INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS proofs (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      expires_at INTEGER NOT NULL,
      receipt TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS publish_intents (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      signing_session_id TEXT NOT NULL,
      draft_hash TEXT NOT NULL,
      approval_method TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      completed_at INTEGER,
      receipt_id TEXT UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS post_receipts (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      intent_id TEXT NOT NULL UNIQUE REFERENCES publish_intents(id),
      platform TEXT NOT NULL,
      post_id TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      envelope TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS post_receipts_platform_post
      ON post_receipts(platform, post_id, issued_at DESC);
  `);
  const accountColumns = db
    .prepare("PRAGMA table_info(accounts)")
    .all()
    .map(({ name }) => name);
  if (!accountColumns.includes("revoked_at"))
    db.exec("ALTER TABLE accounts ADD COLUMN revoked_at INTEGER");
  const account = db.prepare("SELECT * FROM accounts WHERE id = ?");
  const credential = db.prepare(
    "SELECT * FROM accounts WHERE credential_id = ?",
  );
  const proof = db.prepare("SELECT * FROM proofs WHERE id = ?");
  const enrollment = db.prepare("SELECT id FROM accounts WHERE subject = ?");
  const insertAccount = db.prepare(
    "INSERT INTO accounts (id, credential_id, public_key, counter) VALUES (?, ?, ?, ?)",
  );
  const updateCounter = db.prepare(
    "UPDATE accounts SET counter = ? WHERE id = ? AND counter = ?",
  );
  const verifyAccount = db.prepare(
    "UPDATE accounts SET assurance = ?, expires_at = ?, subject = ?, attestation = ? WHERE id = ?",
  );
  const insertProof = db.prepare(
    "INSERT INTO proofs (id, account_id, expires_at) VALUES (?, ?, ?)",
  );
  const publish = db.prepare(
    "UPDATE proofs SET receipt = ? WHERE id = ? AND account_id = ? AND receipt IS NULL AND expires_at > ?",
  );
  const purge = db.prepare(
    "DELETE FROM proofs WHERE receipt IS NULL AND expires_at <= ?",
  );
  const publishIntent = db.prepare(
    "SELECT * FROM publish_intents WHERE id = ?",
  );
  const insertPublishIntent = db.prepare(
    `INSERT INTO publish_intents
      (id, account_id, signing_session_id, draft_hash, approval_method, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const purgePublishIntents = db.prepare(
    "DELETE FROM publish_intents WHERE completed_at IS NULL AND expires_at <= ?",
  );
  const postReceipt = db.prepare("SELECT * FROM post_receipts WHERE id = ?");
  const postReceiptForIntent = db.prepare(
    "SELECT * FROM post_receipts WHERE intent_id = ?",
  );
  const postReceiptForPost = db.prepare(
    `SELECT * FROM post_receipts
      WHERE platform = ? AND post_id = ?
      ORDER BY issued_at DESC, id DESC LIMIT 1`,
  );
  const insertPostReceipt = db.prepare(
    `INSERT INTO post_receipts
      (id, version, account_id, intent_id, platform, post_id, content_hash, issued_at, envelope)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const finishPublishIntent = db.prepare(
    `UPDATE publish_intents SET completed_at = ?, receipt_id = ?
      WHERE id = ? AND account_id = ? AND completed_at IS NULL AND expires_at > ?`,
  );

  return {
    account: (id) => account.get(id),
    credential: (id) => credential.get(id),
    proof: (id) => proof.get(id),
    enrolled: (subject) => enrollment.get(subject),
    insertAccount: (id, key) =>
      insertAccount.run(id, key.id, key.publicKey, key.counter),
    updateCounter: (id, oldCounter, counter) =>
      updateCounter.run(counter, id, oldCounter).changes === 1,
    verifyAccount: (id, { assurance, expiresAt, subject, attestation }) =>
      verifyAccount.run(assurance, expiresAt, subject, attestation, id),
    reserve: (id, owner, expiresAt, now) => {
      purge.run(now);
      return insertProof.run(id, owner, expiresAt);
    },
    publish: (id, owner, envelope, now) =>
      publish.run(JSON.stringify(envelope), id, owner, now).changes === 1,
    publishIntent: (id) => publishIntent.get(id),
    reservePublishIntent: (
      id,
      owner,
      signingSessionId,
      draftHash,
      approvalMethod,
      expiresAt,
      now,
    ) => {
      purgePublishIntents.run(now);
      return insertPublishIntent.run(
        id,
        owner,
        signingSessionId,
        draftHash,
        approvalMethod,
        expiresAt,
      );
    },
    postReceipt: (id) => postReceipt.get(id),
    postReceiptForPost: (platform, postId) =>
      postReceiptForPost.get(platform, postId),
    postReceiptsForPosts: (platform, postIds) => {
      if (!postIds.length) return [];
      const placeholders = postIds.map(() => "?").join(", ");
      return db
        .prepare(
          `SELECT * FROM post_receipts
            WHERE platform = ? AND post_id IN (${placeholders})
            ORDER BY issued_at DESC, id DESC`,
        )
        .all(platform, ...postIds)
        .filter(
          (row, index, rows) =>
            rows.findIndex(({ post_id }) => post_id === row.post_id) === index,
        );
    },
    finalizePublishIntent: (id, owner, record, now) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const intent = publishIntent.get(id);
        if (!intent || intent.account_id !== owner || intent.expires_at <= now) {
          db.exec("ROLLBACK");
          return { status: "invalid" };
        }
        if (intent.completed_at !== null) {
          const existing = postReceiptForIntent.get(id);
          db.exec("COMMIT");
          const same =
            existing?.platform === record.platform &&
            existing.post_id === record.postId &&
            existing.content_hash === record.contentHash;
          return { status: same ? "existing" : "conflict", receipt: existing };
        }
        insertPostReceipt.run(
          record.id,
          record.version,
          owner,
          id,
          record.platform,
          record.postId,
          record.contentHash,
          record.issuedAt,
          JSON.stringify(record.envelope),
        );
        const completed = finishPublishIntent.run(
          record.issuedAt,
          record.id,
          id,
          owner,
          now,
        );
        if (completed.changes !== 1) throw new Error("Intent completion raced");
        db.exec("COMMIT");
        return { status: "created", receipt: postReceipt.get(record.id) };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => db.close(),
  };
}
