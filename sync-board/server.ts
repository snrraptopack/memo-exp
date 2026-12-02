import { postgresBus, serve } from '@auwla/server';
import { define } from './server/define';
import { database } from './server/database/db';
import './server/services/database';
import { App } from './src/App.auwla';

const app = serve({
  define,
  bus: postgresBus(database(), { channel: 'auwla_sync_board' }),
});

app.ssr(App);

export default app;
