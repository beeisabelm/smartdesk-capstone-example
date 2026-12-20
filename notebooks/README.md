# Notebooks

Two Jupyter notebooks that read what the TypeScript code already produces and turn it into comparisons and charts.

| Notebook | Question it answers | Needs |
|---|---|---|
| `01_retrieval_eval.ipynb` | Does dense or hybrid retrieval fix any BM25 miss? Where do the modes disagree? How close does each question sit to the gate-1 threshold? | `npm ci && npm run build`; an `OPENAI_API_KEY` for the vector/hybrid modes (BM25 runs without one) |
| `02_ops_analysis.ipynb` | What does a turn cost by outcome, where does the time go, does the prompt cache ever fire, how did the two gates behave, what did one session look like end to end? | A turn log: `SMARTDESK_URL=http://<host>:<port>` for a running server (`API_TOKEN` honoured), or `app/data/turns.jsonl` locally |

```bash
pip install -r notebooks/requirements.txt
jupyter lab notebooks/            # or open the folder in VS Code
```

Run all cells. Charts and the §4 summary table for `docs/EVALUATION.md` are written to `notebooks/out/` (gitignored).
The committed outputs come from a local run; re-run against your own key and box before you quote the numbers.

The notebooks follow the Capstone rubric policies and implement the following:

- outputs committed, so a reviewer sees the result without running anything;
- every number comes from the project's own evaluator or log, never typed in;
- the "Findings" cell is computed, so it stays true after a re-run;
- no keys, hosts or ids in cells — configuration comes from the environment.
