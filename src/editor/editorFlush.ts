// A revision-bound autosave should not force an already scheduled publication
// early: the newer revision would invalidate that save. Other callers need latest.
export type EditorFlush = (options?: { deferPending?: boolean }) => boolean
