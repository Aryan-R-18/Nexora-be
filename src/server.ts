import { buildApp } from './app';
import { env } from './config/env';

buildApp().then((app) => {
  app.listen({ port: env.PORT, host: '0.0.0.0' }, (err) => {
    if (err) { console.error(err); process.exit(1); }
    console.log(`Server running on port ${env.PORT}`);
  });
});
