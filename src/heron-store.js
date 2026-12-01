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
      attestation TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS proofs (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      expires_at INTEGER NOT NULL,
      receipt TEXT
    ) STRICT;
  `);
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
    close: () => db.close(),
  };
}
