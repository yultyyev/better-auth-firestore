# Transaction reads miss a staged update on the field they filter by

Inside `adapter.transaction`, a read sends its filter to Firestore, which still holds the committed document. `txMatches` merges the transaction's staged creates (`createsMatching`) and re-checks every document Firestore returns against its staged version (`overlay`), but a staged update that moves a document *into* the filter is never seen. Firestore doesn't return the document, and nothing else looks at it.

On `main`: update a user's `name` from `old` to `new` inside a transaction, then `findOne` where `name == "new"`, and you get `null`. The same holds for any field Firestore filters on (an equality, the single range field, a long value's prefix range).

Fix: have `txMatches` also check staged updates of the model against the whole where clause, as it does for creates, and drop their Firestore copies. better-auth's own transactions don't read a row back by a field they just changed, so this hasn't surfaced. Raised by Codex on the 1,500-byte values PR.
