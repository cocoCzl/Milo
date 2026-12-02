// Keep the distinguishing end visible while CSS elides the beginning. Split
// by code point so a boundary cannot turn a non-BMP filename into broken text.
export function DocumentTabName({ title }: { title: string }) {
  const characters = Array.from(title)
  const split = characters.length > 20
  return (
    <span className="document-tab__name" aria-hidden="true">
      <span className="document-tab__name-start">
        {split ? characters.slice(0, -16).join('') : title}
      </span>
      {split ? (
        <span className="document-tab__name-end">
          <span>{characters.slice(-16).join('')}</span>
        </span>
      ) : null}
    </span>
  )
}
