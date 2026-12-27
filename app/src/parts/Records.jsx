/** Everything that happened, each with its public record. */
export function Records({ state, network }) {
  const { explorer, headcount, postmark } = network;
  return (
    <>
      <h2>Trip number {state.trip}</h2>
      {state.records.length > 0 && <p class="lead">The links open the public record on the test network.</p>}
      <ol class="records" reversed>
        {state.records.toReversed().map(({ text, hash }, i, all) => (
          <li key={all.length - i}>
            {hash ? <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer">{text}</a> : `${text}, from another page`}
          </li>
        ))}
      </ol>
      <h3>The two contracts</h3>
      <ul class="records">
        <li><a href={`${explorer}/contract/${headcount}`} target="_blank" rel="noreferrer">Headcount, the pot</a></li>
        <li><a href={`${explorer}/contract/${postmark}`} target="_blank" rel="noreferrer">Postmark, which checks receipts</a></li>
      </ul>
    </>
  );
}
