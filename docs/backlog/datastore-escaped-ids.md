# Imported Datastore ids in `__esc…__` or `__bytes…__` form can't be looked up by id

Firestore accepts undocumented document ids for imported Datastore key names that a plain id can't hold:

- `__esc…__` for names that need escaping: `__esca~1b__` is the key `a/b`. The emulator rejects `__esc__` as "unnecessarily escaped".
- `__bytes…__` for non-UTF-8 names: `__bytes_w==__` is the byte `0xff`. The emulator rejects `__bytesYQ==__` as "valid UTF-8 bytes encoded as non-UTF-8".

`isDocumentId` treats every `__.+__` id other than `__id<int64>__` as reserved, so such a document can't be found by id. Handle it only if someone reports one, since neither encoding is documented.
