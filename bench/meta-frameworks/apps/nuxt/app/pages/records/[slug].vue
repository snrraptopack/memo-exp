<script setup lang="ts">
const route = useRoute();
const { data: record } = await useFetch(`/api/records/${route.params.slug}`);
const filter = ref('');
const pressed = ref(0);
const shown = computed(() => record.value!.tracks.filter((track) => track.title.toLowerCase().includes(filter.value.toLowerCase())));
</script>

<template>
  <main v-if="record">
    <h1>Listening room</h1>
    <p>On air: {{ record.slug }}</p>
    <input id="filter" v-model="filter" aria-label="Search" />
    <button id="count" @click="pressed++">Pressed {{ pressed }}</button>
    <ol>
      <li v-for="track of shown" :key="track.id">{{ track.title }} by {{ track.artist }}</li>
    </ol>
    <NuxtLink id="next" :to="`/records/${record.next}`">Next record</NuxtLink>
    <footer id="serial">{{ record.serial }}</footer>
  </main>
</template>
