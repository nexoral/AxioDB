import FileSystem from "fs/promises";
import FileSystemSync from "fs";
import ResponseHelper from "../../Helper/response.helper";
import Logger from "../../Helper/Logger.helper";
import {
  ErrorInterface,
  SuccessInterface,
} from "../../config/Interfaces/Helper/response.helper.interface";

export default class FolderManager {
  private readonly fileSystem: typeof FileSystem;
  private readonly fileSystemSync: typeof FileSystemSync;
  private readonly responseHelper: ResponseHelper;

  constructor() {
    this.fileSystem = FileSystem;
    this.fileSystemSync = FileSystemSync;
    this.responseHelper = new ResponseHelper();
  }

  public async CreateDirectory(
    path: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      await this.fileSystem.mkdir(path, { recursive: true });
      return this.responseHelper.Success(`Directory created at: ${path}`);
    } catch (error) {
      return this.responseHelper.Error(`Failed to create directory: ${error}`);
    }
  }

  public async DeleteDirectory(
    path: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      await this.fileSystem.rm(path, { recursive: true, force: true });
      return this.responseHelper.Success(`Directory deleted: ${path}`);
    } catch (error) {
      return this.responseHelper.Error(`Failed to delete directory: ${error}`);
    }
  }

  public async DirectoryExists(
    path: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      await this.fileSystem.access(path);
      return this.responseHelper.Success(false);
    } catch {
      return this.responseHelper.Error(true);
    }
  }

  public async ListDirectory(
    path: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      const contents = await this.fileSystem.readdir(path);
      return this.responseHelper.Success(contents);
    } catch (error) {
      return this.responseHelper.Error(`Failed to list directory: ${error}`);
    }
  }

  public async MoveDirectory(
    oldPath: string,
    newPath: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      await this.fileSystem.rename(oldPath, newPath);
      return this.responseHelper.Success(`Moved directory to: ${newPath}`);
    } catch (error) {
      return this.responseHelper.Error(`Failed to move directory: ${error}`);
    }
  }

  /**
   * Unlocks a directory by applying safe, restrictive permissions (0o750: owner rwx, group r-x, others none)
   * in accordance with the principle of least privilege (CWE-732).
   * Avoids world-writable directory permissions (0o777) that could allow arbitrary modification
   * or deletion of database files by untrusted local users.
   *
   * @param path - Directory path to unlock
   * @returns SuccessInterface if successful, ErrorInterface otherwise
   */
  public async UnlockDirectory(
    path: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      await this.fileSystem.chmod(path, 0o750);
      return this.responseHelper.Success(`Directory unlocked: ${path}`);
    } catch (error) {
      return this.responseHelper.Error(`Failed to unlock directory: ${error}`);
    }
  }

  /** Handles permission issues by temporarily modifying permissions if needed. */
  public async GetDirectorySize(
    path: string,
  ): Promise<SuccessInterface | ErrorInterface> {
    try {
      try {
        await this.fileSystem.access(path);
      } catch (error) {
        return this.responseHelper.Error(
          `Directory does not exist or is inaccessible: ${error}`,
        );
      }

      const size = await this.calculateDirectorySizeRecursively(path);
      return this.responseHelper.Success(size);
    } catch (err) {
      Logger.error(`Error getting directory size: ${err}`);
      return this.responseHelper.Error(`Failed to get directory size: ${err}`);
    }
  }

  /**
   * Calculates directory size recursively using Node.js native functions.
   */
  private async calculateDirectorySizeRecursively(
    dirPath: string,
  ): Promise<number> {
    let totalSize = 0;
    const BATCH_SIZE = 64;

    try {
      const entries = await this.fileSystem.readdir(dirPath, {
        withFileTypes: true,
      });

      for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        const batch = entries.slice(i, i + BATCH_SIZE);
        const sizes = await Promise.all(
          batch.map(async (entry) => {
            const itemPath = `${dirPath}/${entry.name}`;
            try {
              if (entry.isDirectory()) {
                return await this.calculateDirectorySizeRecursively(itemPath);
              }
              if (entry.isFile()) {
                return (await this.fileSystem.stat(itemPath)).size;
              }
            } catch (itemError) {
              Logger.warn(
                `Skipping item during size calculation: ${itemPath}: ${itemError}`,
              );
            }
            return 0;
          }),
        );

        for (const s of sizes) totalSize += s;
      }
    } catch (error) {
      Logger.warn(
        `Error reading directory during size calculation: ${dirPath}: ${error}`,
      );
    }

    return totalSize;
  }
}
