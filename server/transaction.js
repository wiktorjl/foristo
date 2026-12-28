let nextSavepoint = 0;

function assertSynchronous(result) {
  if (result && typeof result.then === 'function') throw new Error('Database transactions must be synchronous.');
  return result;
}

// SAVEPOINT works both inside an existing transaction and as the outermost
// transaction, so migrations can call the same helpers as ordinary mutations.
function withTransaction(db, run) {
  const savepoint = `turbo_transaction_${++nextSavepoint}`;
  db.exec(`SAVEPOINT ${savepoint}`);
  try {
    const result = assertSynchronous(run());
    db.exec(`RELEASE ${savepoint}`);
    return result;
  } catch (error) {
    db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
    throw error;
  }
}

function transaction(db, begin, run) {
  db.exec(begin);
  try {
    const result = assertSynchronous(run());
    db.exec('COMMIT');
    return result;
  } catch (error) {
    // A failed COMMIT can leave the transaction open; some errors end it.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Writes take SQLite's write lock up front. A deferred transaction that reads
// before writing can fail with SQLITE_BUSY instead of waiting for the lock when
// another connection (an import worker, history maintenance) writes first.
function immediateTransaction(db, run) {
  return transaction(db, 'BEGIN IMMEDIATE', run);
}

// Every read inside sees one snapshot, even while other connections write.
function readTransaction(db, run) {
  return transaction(db, 'BEGIN', run);
}

module.exports = { withTransaction, immediateTransaction, readTransaction };
