# Utility Module: redisClient

This module provides a configured Redis client instance for use throughout the application. It handles connection setup, environment-based configuration, and event logging for Redis connectivity. The client is created using the [node-redis](https://github.com/redis/node-redis) library and is exported as a singleton.

## Configuration

The client uses `REDIS_URL`, with `redis://localhost:6379` as the default. Use `rediss://` for remote connections. The client verifies the server certificate and hostname. Set `REDIS_CA_FILE` for a private CA. Plaintext connections require loopback or a local Unix socket. The legacy `redis://h:` password convention is also supported on loopback.

## Exported Constants

| Name         | Type         | Description                                      |
|--------------|--------------|--------------------------------------------------|
| redisClient  | RedisClient  | Configured and connected Redis client instance.   |

## Event Listeners

The client sets up the following event listeners for logging and debugging:

| Event         | Handler Description                                      |
|---------------|---------------------------------------------------------|
| error         | Logs Redis client errors to the console.                |
| connect       | Logs when the client successfully connects.             |
| reconnecting  | Logs when the client is attempting to reconnect.        |
| ready         | Logs when the client is ready to use.                   |

## Usage

You can import and use the `redisClient` instance in other modules to interact with Redis.

```javascript
const redisClient = require('./path/to/redisClient');

// Example: Set a value
await redisClient.set('key', 'value');

// Example: Get a value
const value = await redisClient.get('key');
```

## Example

```javascript
const redisClient = require('./redisClient');

async function cacheData(key, value) {
  await redisClient.set(key, value);
}

async function getCachedData(key) {
  return await redisClient.get(key);
}
```

## Notes

- The client is connected immediately upon module load via `redisClient.connect()`.
- Errors during connection are caught and logged.
- The configuration supports both standard and TLS-secured Redis connections.
- The `legacyMode` option is toggled based on the connection type for compatibility with older Redis command APIs.

## Related

- [node-redis documentation](https://github.com/redis/node-redis)
- [Heroku Redis documentation](https://devcenter.heroku.com/articles/heroku-redis)

---

**Exported by:**  
```js
module.exports = redisClient;
```
**Type:**  
`RedisClient` instance from the `redis` package.