export type RefundAmounts = {
  currency: string
  refunded_amount: string
  pending_amount: string
}

export default function RefundSummary({ summary, lang = 'ru' }: { summary?: RefundAmounts | null; lang?: 'ru' | 'en' }) {
  if (!summary) return null
  const { currency, refunded_amount, pending_amount } = summary
  return <>
    {!/^0(?:\.0+)?$/.test(refunded_amount) && <p>{lang === 'ru' ? 'Возвращено:' : 'Refunded:'} {refunded_amount} {currency}</p>}
    {!/^0(?:\.0+)?$/.test(pending_amount) && <p>{lang === 'ru' ? 'Возврат в обработке:' : 'Refund pending:'} {pending_amount} {currency}</p>}
  </>
}
