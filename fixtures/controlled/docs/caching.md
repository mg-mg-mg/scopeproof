# Caching

Responses are cached in-process by the cache plugin. The default TTL is 60
seconds and the cache keeps at most 500 entries. Cache misses are not retried;
the cache layer has its own single-attempt policy and does not read the retry
count from the policy layer.

The cache is per process and is cleared on restart. TTL overrides are accepted
per call and are not persisted.
