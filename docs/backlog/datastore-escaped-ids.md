# Imported Datastore ids in `__esc…__` form can't be looked up by id

Firestore accepts undocumented `__esc…__` document ids for imported Datastore key names that need escaping: `__esca~1b__` is the key `a/b`, and the emulator rejects `__esc__` as "unnecessarily escaped". `isDocumentId` treats every `__.*__` id other than `__id<int64>__` as reserved, so such a document can't be found by id. Handle it only if someone reports one, since the encoding isn't documented.
