# React 19

```tsx
import React, { useState } from 'react';

export default function Counter() {
  const [count, setCount] = useState(0);

  return (
    <button onClick={() => setCount(count + 1)}>
      {'React ' + React.version + ' counter: ' + count}
    </button>
  );
}
```
