/**
 * @summary Decided front-door wording as data: the phrases `check-guides.mjs` reports in `README.md`,
 * `.github/VISION.md` and the Markdown below `learn/benefits/`. A HARD row fails the run, a WARN row warns.
 * Matching is per line, so a phrase wrapped over a line break is not found.
 *
 * A row arrives by pull request, with the record that decided it in `authority`. The same pull request adds the line
 * the row finds, and a near miss it leaves alone, to `test-check-guides.mjs`.
 */

/**
 * @member {Object[]} FRONT_DOOR_PHRASES `{id, pattern, severity, detail, authority}`
 */
export const FRONT_DOOR_PHRASES = Object.freeze([{
    id       : 'not-designed-for',
    pattern  : /\bnot designed for\b/i,
    severity : 'HARD',
    detail   : 'a caveat that gates the product to a niche; express a material limit as the next step on that path',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'stick-with-other-library',
    pattern  : /\bstick with (React|Vue|Angular|Svelte)\b/i,
    severity : 'HARD',
    detail   : 'it sends the reader to another library for their app; lead with the product\'s own capability breadth',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'remains-a-viable-choice',
    pattern  : /\bremains? a viable choice\b/i,
    severity : 'HARD',
    detail   : 'it concedes the reader\'s app to another library; credit its strengths without conceding the app',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'best-in-class-concession',
    pattern  : /\bbest-in-class\b[^.\n]{0,80}\bstandard business applications\b/i,
    severity : 'HARD',
    detail   : 'fair technical credit for another library is fine; conceding standard business applications is not',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'role-grid',
    pattern  : /^(?:(?:[-*+]|\d+[.)]|\|)\s*)?(?:(?:\*\*|__)\s*)?For (?:a CTO|an architect|a developer|an engineering lead)(?:\*\*|__)?\s*:/i,
    severity : 'WARN',
    detail   : 'a role grid is hollow marketing filler; earn each stake with concrete proof in the narrative, or cut it',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'ai-llm-maintainer',
    pattern  : /\bAI\s*\/\s*LLM maintainers?\b/i,
    severity : 'HARD',
    detail   : 'it reads to outsiders as a human maintaining an AI; say what an agent on "your team" can do',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'model-working-here',
    pattern  : /\bif you are a model working here\b/i,
    severity : 'HARD',
    detail   : 'teams adopt the working model, so say what the reader\'s own team\'s agents can have',
    authority: 'guide-authoring-bar.md §2'
}, {
    id       : 'named-ai-peers',
    pattern  : /\bnamed (?:AI (?:peer )?(?:maintainers?|agents?|peers?)|(?:peer )?(?:maintainers?|peers?))\b/i,
    severity : 'HARD',
    detail   : 'a name as an adjective reads as a shipped persona; say what the peers do in their own name',
    authority: 'neomjs/neo#21595'
}, {
    id       : 'record-anyone-can-read',
    pattern  : /\ba record (anyone|everyone|you) can (read|prove)\b/i,
    severity : 'HARD',
    detail   : 'true of every open-source repository; say what the team does that others do not',
    authority: 'neomjs/neo#21595'
}, {
    id       : 'one-human-directs',
    pattern  : /\bone human directs\b/i,
    severity : 'HARD',
    detail   : 'the peers are not directed; the human holds one merge decision, by choice',
    authority: 'neomjs/neo#21595'
}]);
