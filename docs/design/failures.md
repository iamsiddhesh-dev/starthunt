# Two failures worth reading

## A payment error taught the agent to recommend a competitor

A model provider answered `402 Payment Required`. What followed:

1. 402 was not on the list of errors worth trying the next model for, so the chain
   stopped at the first one.
2. The re-rank runs in batches, and one failed batch took the whole search down.
3. The error left the search tool uncaught, and the AI SDK hands such an error to
   the model as the tool's result.
4. Nothing told the model what a raw error means, so it made something up. It told
   a real user that the search "spat a payment required error" and that they should
   look on another job site.

Three fixes, one for each link: 402 moves on to the next model, a batch fails
alone, and an error never reaches the model as it is. The tool answers with a
plain sentence instead.

## A SQL injection behind an apostrophe

The filter for local jobs put the person's own location text inside a quoted piece
of SQL. A helper escaped it first, but for regular expressions, and an apostrophe
means nothing there. So a location of `Pune' OR 1=1 --` would have closed the
quote and added to the query, on a database that holds resumes and encrypted keys.

A security review of the code found it, and it had been live until then. The host
keeps logs for about 30 minutes, so we cannot say whether anyone tried it. The
value is now a bound parameter, and so are two constants beside it that were never a risk, so
that no unsafe-looking pattern is left to copy.
