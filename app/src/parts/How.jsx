/** Why nobody has to be trusted to say who paid. */
export function How({ network }) {
  return (
    <>
      <h2>How does the pot know?</h2>
      <p class="lead">
        A Stellar contract is not told when money arrives. It only sees its balance go up, not who paid or for which
        child. Most apps run a server to fill that gap, and everyone has to trust it.
      </p>
      <ol class="how">
        <li><b>One address each.</b> Every place has its own payment address. All of them lead to the same pot.</li>
        <li><b>The network keeps a record.</b> The amount, the sender and the address go into the ledger. A few seconds later, validators sign ledgers built on top of it.</li>
        <li><b>Anyone hands in the receipt.</b> The contract checks {network.validatorsNeeded} signatures from different validators, then follows the record back to this one payment. Change one digit and it says no.</li>
      </ol>
      <h3>What to know first</h3>
      <ul class="how">
        <li>This is a test network demo. The money is free and worth nothing, and nobody has audited the contracts.</li>
        <li>The families are invented. Their payments are real test transactions.</li>
        <li>The contract trusts the {network.validators.length} validators that run the test network, as every account on it does.</li>
      </ul>
      <p><a href="https://github.com/kyisaiah47/headcount" target="_blank" rel="noreferrer">Read the code</a></p>
    </>
  );
}
