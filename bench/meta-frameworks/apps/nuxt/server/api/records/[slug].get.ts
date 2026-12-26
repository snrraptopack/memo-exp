export default defineEventHandler((event) => recordOf(getRouterParam(event, 'slug')!));
