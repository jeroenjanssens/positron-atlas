import numpy as np, pandas as pd
rng = np.random.default_rng(42)
n = 1000
k = rng.integers(0, 3, n)
centers = rng.normal(0, 10, (3, 20))
df = pd.DataFrame(centers[k] + rng.normal(0, 1, (n, 20)), columns=[f'x{i}' for i in range(20)])
df['group'] = [f'grp_{v}' for v in k]
