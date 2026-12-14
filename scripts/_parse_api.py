"""Parse the public Python API from api.py and emit JSON.

Usage: uv run --project python python scripts/_parse_api.py python/positron_atlas/api.py
"""

import ast
import inspect
import json
import sys
import pathlib


def get_docstring(node: ast.AST) -> str | None:
    """Return the first docstring of a function/class node, or None."""
    if (
        node.body  # type: ignore[attr-defined]
        and isinstance(node.body[0], ast.Expr)  # type: ignore[attr-defined]
        and isinstance(node.body[0].value, ast.Constant)  # type: ignore[attr-defined]
    ):
        return inspect.cleandoc(node.body[0].value.value)  # type: ignore[attr-defined]
    return None


def sig_args(func: ast.FunctionDef) -> list[str]:
    """Return the argument strings (excluding self), with type annotations."""
    args_out: list[str] = []
    args = func.args.args
    for arg in args:
        if arg.arg == "self":
            continue
        a = arg.arg
        if arg.annotation:
            a += ": " + ast.unparse(arg.annotation)
        args_out.append(a)
    # Merge defaults
    no_self = [a for a in args if a.arg != "self"]
    n_defaults = len(func.args.defaults)
    offset = len(no_self) - n_defaults
    for i, default in enumerate(func.args.defaults):
        idx = offset + i
        if idx < len(args_out):
            args_out[idx] = args_out[idx] + " = " + ast.unparse(default)
    return args_out


src = pathlib.Path(sys.argv[1]).read_text()
tree = ast.parse(src)
members: list[dict] = []

for node in ast.iter_child_nodes(tree):
    # _atlas_open → documented as atlas.open
    if isinstance(node, ast.FunctionDef) and node.name == "_atlas_open":
        args = sig_args(node)
        ret = ast.unparse(node.returns) if node.returns else None
        docstring = get_docstring(node)
        members.append(
            {
                "class": None,
                "kind": "function",
                "name": "open",
                "args": args,
                "return_type": ret,
                "docstring": docstring,
            }
        )

    # Public classes
    if isinstance(node, ast.ClassDef) and node.name in ("SaveRequest", "_AtlasHandle"):
        klass = node.name
        for item in ast.iter_child_nodes(node):
            if not isinstance(item, ast.FunctionDef):
                continue
            name = item.name
            if name.startswith("_"):
                continue  # skip private + dunder methods
            decorators = [ast.unparse(d) for d in item.decorator_list]
            is_property = "property" in decorators
            is_setter = any(".setter" in d for d in decorators)
            if is_setter:
                continue  # setter documented with getter
            args = sig_args(item)
            ret = ast.unparse(item.returns) if item.returns else None
            docstring = get_docstring(item)
            members.append(
                {
                    "class": klass,
                    "kind": "property" if is_property else "method",
                    "name": name,
                    "args": args,
                    "return_type": ret,
                    "docstring": docstring,
                }
            )

print(json.dumps(members, indent=2))
