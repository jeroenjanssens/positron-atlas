import numpy as np, pandas as pd
rng = np.random.default_rng(42)
n = 1000
df = pd.DataFrame({'x': rng.normal(0, 1, n), 'y': rng.normal(0, 1, n), 'time': rng.uniform(0, 1, n)})
