typedef unsigned long size_t;
int madvise(void *addr, size_t length, int advice) { return 0; }
int posix_madvise(void *addr, size_t length, int advice) { return 0; }
