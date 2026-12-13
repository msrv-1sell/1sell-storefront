export type RefundAmounts = {
  currency: string
  refunded_amount: string
  pending_amount: string
}

export default function RefundSummary({ summary }: { summary?: RefundAmounts | null }) {
  if (!summary) return null
  const { currency, refunded_amount, pending_amount } = summary
  return <>
    {refunded_amount !== '0.00' && <p>Возвращено: {refunded_amount} {currency}</p>}
    {pending_amount !== '0.00' && <p>Возврат в обработке: {pending_amount} {currency}</p>}
  </>
}
