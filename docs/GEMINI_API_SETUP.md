# Google AI Studio API setup

FLENVN can use the Gemini Developer API instead of Vertex AI for word suggestions,
context explanations, translation, chat, vocabulary collection, listening content,
and vocabulary labeling. Other providers, including the existing OpenAI topic
endpoint, are unchanged.

## Configuration

Create a key at https://aistudio.google.com/api-keys. Keep the project on the Free
tier initially, and check its actual quotas at https://aistudio.google.com/rate-limit.
Set these in the backend environment only:

```dotenv
GEMINI_API_KEY=<secret>
GEMINI_MODEL=gemini-3.5-flash-lite
```

An API key takes precedence over existing Vertex project credentials. The SDK is
explicitly configured with `vertexai: false` in this mode. Without a key, existing
Vertex configuration remains supported. `GEMINI_FALLBACK_MODEL` defaults to the
primary Gemini model, so there is no automatic second-model retry or paid-model
fallback. Existing response validation and feature timeouts remain in place.

For local tests, the repository root `.env.local` is ignored by Git. This is a
secret staging file: the application does not automatically load it. Supply the
variables explicitly or put them in the environment file used by your runtime.
On production EC2 the deploy script reads `/opt/flenvn/api.extra.env`; protect
that file and restart/deploy the API container after updating it. Never include
the key in source, container images, frontend variables, or logs.

## Free tier and later upgrades

Using a free-listed model does not enforce a spending cap: billing follows the
Google project. Keep paid billing disabled while evaluating the free tier.
Exhausting quota may produce unavailable responses or empty word suggestions;
it does not trigger an automatic upgrade. When ready, enable billing for the
same project to increase quotas without necessarily changing the model. A model
change can be made separately through `GEMINI_MODEL`.

Free-tier content may be used by Google to improve its products. Review current
terms before sending sensitive learner content.

Official references:
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/billing

## Validation status

Local unit tests cover API-key-only translation and word lookup, API-key precedence
for chat, default model selection, and API-key-only auto-label configuration.
Live requests using the key supplied in the local production environment file
passed on 2026-12-10: word lookup returned three meanings, translation returned
Vietnamese text, and chat returned a Vietnamese explanation. Production deployment
is separate. Successful requests do not establish the project billing tier or
remaining free quota.

Word suggestion source metadata retains the existing `vertex` compatibility value.
No database schema or frontend enum migration is included in this change.
