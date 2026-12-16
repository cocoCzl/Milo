// The native picker authorizes ONE destination (including its overwrite
// prompt and filesystem scope). Never append/trim an extension afterwards.
export function validateSaveDialogPath(path: string | null, extensions: readonly string[]) {
  if (path === null) return null
  if (!extensions.some((extension) => path.toLowerCase().endsWith(`.${extension}`)))
    throw new Error(
      `Choose a filename with a supported extension (${extensions.map((ext) => `.${ext}`).join(', ')}). No file was written.`,
    )
  return path
}
