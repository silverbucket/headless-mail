const storageKey = "headless-mail.aliases";

export function setupSender(account, { from, alias }) {
  const custom = document.querySelector("#custom-sender");
  const forget = document.querySelector("#forget-alias");
  const status = document.querySelector("#alias-status");
  let saved = new Map();
  try {
    for (const [email, aliases] of JSON.parse(localStorage.getItem(storageKey) || "[]")) {
      if (Array.isArray(aliases)) saved.set(email, aliases.filter(item => typeof item === "string"));
    }
  } catch {
    // Custom addresses can still be used when storage is unavailable.
  }

  function select() {
    custom.hidden = from.value !== "custom";
    alias.disabled = custom.hidden;
    forget.hidden = !from.value || !custom.hidden;
    status.textContent = "";
  }

  function reset(address = account.value, selected = "") {
    const aliases = saved.get(address) ?? [];
    from.replaceChildren(
      new Option(address || "Account email", ""),
      ...aliases.map(item => new Option(item, item)),
      new Option("Custom address…", "custom"),
    );
    from.value = selected;
    alias.value = "";
    select();
  }

  function update(aliases, selected = "") {
    if (aliases.length) saved.set(account.value, aliases);
    else saved.delete(account.value);
    reset(account.value, selected);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...saved]));
    } catch {
      status.textContent = "Storage unavailable. This change applies only to this tab.";
    }
  }

  from.onchange = select;
  account.addEventListener("input", () => reset());
  document.querySelector("#save-alias").onclick = () => {
    if (!account.reportValidity() || !alias.reportValidity()) return;
    const address = alias.value;
    if (address === account.value) return reset();
    const aliases = new Set(saved.get(account.value));
    aliases.add(address);
    update([...aliases], address);
  };
  forget.onclick = () => update(saved.get(account.value).filter(item => item !== from.value));

  reset();
  return {
    value: () => from.value === "custom" ? alias.value : from.value || account.value,
    reset,
    clear() {
      saved.clear();
      try { localStorage.removeItem(storageKey); } catch {}
      reset("");
    },
  };
}
