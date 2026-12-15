# A type with no resource schema is read from its write components

The codegen found a type by its `<Type>Resource` component, and a server now leaves that component out when no response renders the type, as with one that is only the document input of a custom action. Such a type is read from the write components that still carry its `type` const (`<Type>CreateRequest`, `<Type>UpdateRequest`, `<Type>AtomicAdd`, `<Type>AtomicUpdate`), and gets a descriptor entry with no read attributes, so the action or write that takes it stays typed and the runtime still routes its relations. A document that declares every resource schema reads exactly as before, because the write components are consulted only for a type no resource schema names.

## Consequences

- A type named only by a `<Type>ResourceIdentifier` gets no entry. An identifier is all a document has for a related type the server does not serve, and it is also all that is left of a served type that relations link to and nothing renders, so the two can't be told apart. A write input takes no reference to either.
- A type with only a delete endpoint, or only relationship endpoints, has no component carrying its `type` const once its resource schema is gone, so it is not a type of the generated client and the MCP package skips its operations.
- A singleton's path is named on its resource schema (`x-singleton`), so a singleton no response renders is read as an ordinary type.
