export function PdfCanvas({
  url,
  initialPage,
}: {
  url: string
  initialPage?: number
  highlightText?: string
  highlightPage?: number
}) {
  const src = initialPage && initialPage > 1 ? `${url}#page=${initialPage}` : url
  return (
    <iframe
      src={src}
      title="PDF preview"
      style={{ width: '100%', height: '100%', minHeight: 540, border: 0, borderRadius: 8, background: '#0b121c' }}
    />
  )
}
