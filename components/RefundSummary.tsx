export type RefundAmounts = {
  currency: string
  refunded_amount: string
  pending_amount: string
}

export default function RefundSummary({ summary }: { summary?: RefundAmounts | null }) {
  if (!summary) return null
  const { currency, refunded_amount, pending_amount } = summary
  return <>
    {!/^0(?:\.0+)?$/.test(refunded_amount) && <p>Возвращено: {refunded_amount} {currency}</p>}
    {!/^0(?:\.0+)?$/.test(pending_amount) && <p>Возврат в обработке: {pending_amount} {currency}</p>}
  </>
}
