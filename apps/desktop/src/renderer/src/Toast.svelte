<script lang="ts">
  interface Props {
    /** A problem, kept until it is dismissed or the next action clears it. */
    notice: string
    /** A passing message, which goes by itself. */
    info: string
    ondismiss: () => void
  }
  let { notice, info, ondismiss }: Props = $props()
</script>

{#if notice}
  <div class="toast problem" role="alert">
    <span>{notice}</span>
    <button class="close" aria-label="Dismiss" onclick={ondismiss}>×</button>
  </div>
{:else if info}
  <div class="toast" role="status"><span>{info}</span></div>
{/if}

<style>
  .toast {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 40;
    max-width: min(380px, calc(100vw - 32px));
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px 10px 14px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--text);
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
    font-size: calc(13px * var(--ui-scale, 1));
  }
  .problem {
    border-color: var(--danger);
  }
  .problem span {
    color: var(--danger);
  }
  .close {
    margin-left: auto;
    padding: 0 4px;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: calc(16px * var(--ui-scale, 1));
    line-height: 1;
    cursor: pointer;
  }
</style>
