// Classic scripts and both UI bundles share a lexical storage namespace in a trial tab.
// No global browser prototypes, live keys, session cookie or account preference are modified.
const { localStorage, sessionStorage, indexedDB } = (() => {
  const account = JSON.parse(document.getElementById("nodo-account").textContent);
  const trial = account.flowTrial;
  document.documentElement.dataset.trialPrefix = trial.prefix;
  const prefix = "nodo." + account.draftSpace + trial.prefix + "/";
  function store(which) {
    const name = key => prefix + key;
    return Object.freeze({
      getItem: key => window[which].getItem(name(key)),
      setItem: (key, value) => window[which].setItem(name(key), value),
      removeItem: key => window[which].removeItem(name(key)),
    });
  }
  return {
    localStorage: store("localStorage"), sessionStorage: store("sessionStorage"),
    indexedDB: Object.freeze({ open: (name, ...args) => window.indexedDB.open(prefix + name, ...args) }),
  };
})();
