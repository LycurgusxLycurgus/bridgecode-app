# Go back to an earlier version

An update can change Bridgecode's database, and an earlier version isn't made for the changed one. It may refuse to open it. If it does open it, don’t use it that way: it doesn’t know the new format, so what it saves could be lost or damaged. Before the first start after such an update, Bridgecode saves a copy of the database as it was. With that copy you can return to the version you had.

Threads and messages created after the update are not in the copy, so they won't appear in the earlier version. Your project files and Git history are not affected.

1. Quit Bridgecode. If it runs as a background service, stop the service too.
2. Open the folder `.bridgecode-app\userdata` in your user folder. The copy is in `before-update`, named like `statev2-119.sqlite`.
3. Move `statev2.sqlite` somewhere safe, along with `statev2.sqlite-wal` and `statev2.sqlite-shm` if they exist. You need them if you change your mind.
4. Copy the file from `before-update` into `userdata` and rename it `statev2.sqlite`.
5. Install the earlier version from its [release page](https://github.com/LycurgusxLycurgus/bridgecode-app/releases) and open it.

Bridgecode keeps one copy, from the latest update that changed the database. If it can't make the copy, for example because the disk is full, it says so and leaves the database unchanged.
