import numpy as np, pandas as pd
rng = np.random.default_rng(42)
n = 1000
k = rng.integers(0, 5, n)
centers = rng.normal(0, 6, (5, 8))
df = pd.DataFrame(centers[k] + rng.normal(0, 1, (n, 8)), columns=[f'x{i}' for i in range(8)])
groups = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']
df['group'] = [groups[ki] for ki in k]
df['value'] = rng.uniform(0, 10, n).astype(np.float32)
