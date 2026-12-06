import multiprocessing

if __name__ == "__main__":
    # A packaged app starts its timing worker processes through this entry point.
    multiprocessing.freeze_support()

    # Worker processes also load this file. Import the app only when starting
    # the main process.
    from pysar.ui.__main__ import main

    raise SystemExit(main())
