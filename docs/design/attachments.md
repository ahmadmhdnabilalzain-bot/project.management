# Attachments: duties of the modules that register a record type

Binding rules: ADR-0007 and `RULINGS.md` §15.

A module makes its records attachable by registering a record type with
`AttachableRecordRegistry`. The attachment code then asks only two things of the parent record: its
attributes, and the view and write permissions the module names. It knows nothing about the parties
on a project.

**The first module that registers a record type must also enforce, with tests:**

- a **suspended** party can neither add nor open a file;
- a **removed** party can neither add nor open a file, its own earlier uploads included;
- a **record-only** party (no login) is never the caller, and its records are reached only through
  the organisation that keeps them.

A file can be attached only to a type that a module has registered. Document control registers drawing revisions and submittal files.
