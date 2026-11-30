// Compatibility entry point: the old DOM-wide selectors cannot navigate a
// windowed mixed tree. Use the shared logical-fixture runner and tree-LABEL.json.
process.env.MILO_DIRECTORY_SCENARIOS ??= 'files-1000,files-10000,mixed,nested'
await import('./measure-windowed-tree.mjs')
