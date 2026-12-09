import type { selectDailyQuote } from '../domain/quotes'

export function DailyQuote({ quote, variant = 'home' }: {
  quote: ReturnType<typeof selectDailyQuote>
  variant?: 'home' | 'race' | 'countdown'
}) {
  return <figure className={`daily-quote daily-quote--${variant}`} data-quote-id={quote.id}>
    {variant === 'home' && <h2>오늘의 명언</h2>}
    <blockquote cite={quote.sourceUrl}>{quote.text}</blockquote>
    <figcaption title={quote.source}>{quote.author}</figcaption>
  </figure>
}
