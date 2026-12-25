<script lang="ts">
  import { addNote, getUser } from './calls.remote';

  let out = $state('');

  async function read() {
    out = JSON.stringify(await getUser('42'));
  }

  async function write() {
    out = JSON.stringify(await addNote({ text: ' Buy milk ' }));
  }
</script>

<main>
  <button id="read" onclick={read}>read</button>
  <button id="write" onclick={write}>write</button>
  <p id="out">{out}</p>
</main>
