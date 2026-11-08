import multiprocessing

from pysar.ui.__main__ import main

if __name__ == "__main__":
    # A packaged app starts its timing worker processes as itself
    multiprocessing.freeze_support()
    raise SystemExit(main())
