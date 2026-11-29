# Search uses Elasticsearch, with Postgres beside it on the results page

Search suggestions (the entries offered under the search box while a Shopper types) are served by Elasticsearch. The search results page (`/ara`) matched on Postgres alone at first; since store-infra#197 it also takes Product matches from Elasticsearch (see below). We chose Elasticsearch to learn it and to be ready for a larger catalog; at today's size Postgres would have been enough. This replaces, for suggestions, the earlier plan in `store-backend` to move to Meilisearch.

## The results page (2026-11-29)

Suggestions could show a Product, for instance for a misspelling, that `/ara` then did not find. Now:

- Elasticsearch finds the Products the suggestion query matches, up to 1,000. Filters, facets, prices, visibility, stock and every sort stay in Postgres.
- By relevance, in-stock Products come first (by live stock); within each, Elasticsearch's matches lead in its order, followed by what only Postgres finds.
- Postgres matching stays beside it rather than being replaced, because Elasticsearch requires every word while Postgres also accepts text that is merely similar. Replacing it could have lost results found today.
- Postgres answers alone when Elasticsearch is off, unreachable, busy, slower than 1 second or not yet indexed, and for queries Elasticsearch would misread: a quote or a `-word`, under 2 or over 100 characters, or over 10 words.

## Considered options

- **Postgres only**: no new service, nothing to keep in sync, and the same matching as the results page. Rejected because it meets neither reason above.
- **Meilisearch**: lighter, and the earlier plan. Rejected in favour of Elasticsearch for the same reasons.
- **Moving suggestions and the results page together**: consistent results, but it means rebuilding filters, facets and visibility rules at once. Deferred; only the matching moved later.
- **Elasticsearch matching alone on the results page**: simpler, but it may lose matches, and a new Product could not be found until the next refresh.
- **The Elasticsearch completion suggester**: very fast, but matches only from the start of an indexed phrase. We use `search_as_you_type`, which matches any word, tolerates typos and can filter.

## Consequences

- The server needs more memory: Elasticsearch gets a 1 GB heap (about 2 GB for the container), at least 2.5 GB must be free before it is enabled, and the recommended minimum server grows to 8 GB.
- Elasticsearch is optional. Without it, or while it is down, suggestions do not appear, `/ara` matches on Postgres alone and everything else works.
- A suggested Product is also found on `/ara`, except for the queries left to Postgres, and except that a sold-out one is hidden by the page's default in-stock filter. A new or edited Product is found at once by what Postgres matches, but can take up to a minute to be found by what only Elasticsearch matches, such as a swapped letter.
- Every text search runs both engines, and Postgres's loose similarity matches remain. If Elasticsearch hangs, each search is up to 1 second slower; there is no circuit breaker.
- As before, a `-word` does not reliably exclude: Postgres's similarity match can bring the word back.
- A background job re-reads every suggestible item each minute instead of reacting to changes, because several writes emit no change signal and some visibility changes happen with no write. Revisit when a full pass no longer fits comfortably in that minute.
- The index is derived data: it is not backed up, only rebuilt.
