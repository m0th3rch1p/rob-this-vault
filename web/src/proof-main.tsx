// The page "Check it yourself" is a file of its own (proof.js), because nobody else needs the checks. main.tsx loads it.
import { render } from "preact";
import { ProofPage } from "./proof";
import { banner, loadChecks } from "./records";

render(<>{banner && <p class="devbanner">{banner}</p>}<ProofPage load={loadChecks} /></>, document.getElementById("app")!);
