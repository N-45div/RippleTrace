import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

// Temporary diagnostic panel: runs the Teamwork Graph probe and shows what
// each query returned. Replaced by the Ripple Trace panel next.
function App() {
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('twgProbe').then(setReport).catch((e) => setError(String(e?.message ?? e)));
  }, []);

  if (error) return <div>Probe failed: {error}</div>;
  if (!report) return <div>Checking Teamwork Graph…</div>;

  return (
    <div style={{ fontFamily: 'sans-serif', fontSize: 13 }}>
      <strong>Teamwork Graph probe for {report.issueKey}</strong>
      <ul>
        {report.results.map((r) => (
          <li key={r.name}>
            {r.ok ? '✅' : '❌'} {r.name}: {r.count} result(s){r.error ? ` (${r.error})` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default App;
