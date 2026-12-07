import { serve } from '@auwla/server';
import { define } from '#server/define';
import { identifyGuest } from '#server/guest';
import { App } from './src/App.auwla';

export { ChatRoom } from '#server/storage/ChatRoom';

const app = serve({ define, state: () => ({}) });
app.use(identifyGuest);
app.ssr(App);

export default app;
