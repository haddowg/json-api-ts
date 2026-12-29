# A write refreshes what it may have changed unless told not to

An atomic batch and a custom action were left for the app to invalidate, since a batch mixes types and an action's effects are the server's own, and the lists they changed went stale with no sign of it. Now a batch invalidates what each recorded operation would alone, an action invalidates its own type's lists unless `invalidates` says otherwise or the server declares it read-only, and a composed read must name the types it is drawn from. An unneeded request costs less than stale data nobody notices.

## Consequences

- `atomicMutationOptions` refetches where it didn't before. `invalidates: false` turns an action's off, and there is no such switch for a batch, as there is none for a create.
- `invalidates` replaces an action's default rather than adding to it, so what is written there is all that happens.
- `jsonApiMutationOptions` keeps no default, having no type to take one from.
