"""Copy ../docs/images into site/images before rendering (docs/images is the one image folder)."""

import shutil
from pathlib import Path

here = Path(__file__).parent
src = here.parent / "docs" / "images"
dst = here / "images"
shutil.rmtree(dst, ignore_errors=True)
shutil.copytree(src, dst)
