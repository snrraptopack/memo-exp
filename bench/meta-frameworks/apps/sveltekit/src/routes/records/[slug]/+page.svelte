<script lang="ts">
  let { data } = $props();
  let filter = $state('');
  let pressed = $state(0);
  const record = $derived(data.record);
  const shown = $derived(record.tracks.filter((track: { title: string }) => track.title.toLowerCase().includes(filter.toLowerCase())));
</script>

<main>
  <h1>Listening room</h1>
  <p>On air: {record.slug}</p>
  <input id="filter" aria-label="Search" bind:value={filter} />
  <button id="count" onclick={() => pressed++}>Pressed {pressed}</button>
  <ol>
    {#each shown as track (track.id)}
      <li>{track.title} by {track.artist}</li>
    {/each}
  </ol>
  <a id="next" href="/records/{record.next}">Next record</a>
  <footer id="serial">{record.serial}</footer>
</main>
