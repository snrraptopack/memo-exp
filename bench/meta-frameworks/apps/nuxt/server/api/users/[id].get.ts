export default defineEventHandler((event) => userOf(getRouterParam(event, 'id')!));
