import React, { useState } from 'react';
import { ActionButton, Text } from '@react-spectrum/s2';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import Copy from '@react-spectrum/s2/icons/Copy';

export default function CodeBlock({ code, language = 'text', label }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setError(''); }
    catch { setError('Unable to copy. Select the code and copy it manually.'); }
  };
  return <div className="agent-code">
    <div className="agent-code-header"><span>{label || language}</span>
      <ActionButton isQuiet size="S" onPress={copy} aria-label="Copy code">
        {copied ? <Checkmark /> : <Copy />}<Text>{copied ? 'Copied' : 'Copy'}</Text>
      </ActionButton>
    </div>
    <pre tabIndex={0}><code className={`language-${language}`}>{code}</code></pre>
    {error ? <p role="status">{error}</p> : null}
  </div>;
}
