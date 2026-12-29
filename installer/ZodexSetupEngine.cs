// Zodex Desktop full-app installer engine (native C#).
// Extracts the embedded Zodex-Desktop zip and creates Windows shortcuts.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace ZodexSetup
{
    internal static class SetupEngine
    {
        public const string Version = "2.3.3";

        public static void Install(string target, Action<string> log, Action<int> progress, bool desktopShortcut)
        {
            if (log == null) log = delegate(string m) { };
            if (progress == null) progress = delegate(int p) { };
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Zodex.app.zip"))
                InstallFiles(target, payload, log, progress);

            string dest = Path.GetFullPath(target.Trim().Trim('"'));
            string exe = Path.Combine(dest, "Codex.exe");
            try
            {
                string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Zodex Desktop.lnk");
                CreateShortcut(startMenu, exe, dest, Path.Combine(dest, "resources", "codex-tray.ico"), "Zodex Desktop");
                log("Created Start Menu shortcut");
            }
            catch (Exception ex) { log("Note: Start Menu shortcut skipped: " + ex.Message); }

            if (desktopShortcut)
            {
                try
                {
                    CreateDesktopShortcut(dest);
                    log("Created desktop shortcut");
                }
                catch (Exception ex) { log("Note: desktop shortcut skipped: " + ex.Message); }
            }
            progress(100);
            log("Zodex Desktop v" + Version + " installed successfully.");
        }

        // Separate from shortcut creation so synthetic payloads can exercise the
        // real file transaction without touching the user's shell or profile.
        internal static void InstallFiles(string target, Stream payload, Action<string> log, Action<int> progress)
        {
            if (log == null) log = delegate(string m) { };
            if (progress == null) progress = delegate(int p) { };
            if (string.IsNullOrEmpty(target) || target.Trim().Length == 0) throw new Exception("Choose an install folder");
            string dest = Path.GetFullPath(target.Trim().Trim('"'));
            if (dest.TrimEnd('\\', '/') == Path.GetPathRoot(dest).TrimEnd('\\', '/'))
                throw new Exception("Choose a folder on a drive, not the drive root");
            string[] protectedRoots = {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Zodex"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".zodex")
            };
            CheckProfilePath(dest, protectedRoots);
            CheckReparsePoints(dest);
            CheckNotRunning(dest);
            if (payload == null) throw new Exception("Embedded application payload missing from installer");

            // Use an existing ancestor on the target volume: all publication and
            // backup moves are same-volume renames, never overwrite-in-place copies.
            string parent = Path.GetDirectoryName(dest.TrimEnd('\\', '/'));
            while (!Directory.Exists(parent))
            {
                if (string.IsNullOrEmpty(parent)) throw new IOException("No accessible installation drive or share");
                parent = Path.GetDirectoryName(parent);
            }
            string work = Path.Combine(parent, ".zodex-setup-" + Guid.NewGuid().ToString("N"));
            string staged = Path.Combine(work, "new");
            string backup = Path.Combine(work, "previous");
            bool keepWork = false;
            List<InstallChange> journal = new List<InstallChange>();
            List<string> createdDirectories = new List<string>();
            log("Installing Zodex Desktop v" + Version + " to " + dest);
            try
            {
                Directory.CreateDirectory(staged);
                log("Extracting and checking application files before changing the installation...");
                List<string> files = new List<string>();
                List<string> directories = new List<string>();
                using (ZipArchive zip = new ZipArchive(payload, ZipArchiveMode.Read))
                {
                    int total = zip.Entries.Count;
                    int done = 0;
                    foreach (ZipArchiveEntry e in zip.Entries)
                    {
                        string name = e.FullName.Replace('\\', '/');
                        if (name.StartsWith("/", StringComparison.Ordinal) || name.IndexOf(':') >= 0)
                            throw new Exception("Invalid package path");
                        int slash = name.IndexOf('/');
                        string rel = slash >= 0 ? name.Substring(slash + 1) : name;
                        if (rel.Length > 0)
                        {
                            rel = rel.Replace('/', Path.DirectorySeparatorChar);
                            string full = PackagePath(staged, rel);
                            string targetPath = PackagePath(dest, rel);
                            CheckProfilePath(targetPath, protectedRoots);
                            CheckReparsePoints(targetPath);
                            if (e.Name.Length == 0 || rel.EndsWith(Path.DirectorySeparatorChar.ToString()))
                            {
                                Directory.CreateDirectory(full);
                                directories.Add(rel.TrimEnd(Path.DirectorySeparatorChar));
                            }
                            else
                            {
                                Directory.CreateDirectory(Path.GetDirectoryName(full));
                                using (Stream es = e.Open())
                                using (FileStream fs = new FileStream(full, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536))
                                {
                                    byte[] buf = new byte[65536];
                                    int r;
                                    while ((r = es.Read(buf, 0, buf.Length)) > 0) fs.Write(buf, 0, r);
                                    if (fs.Length != e.Length) throw new Exception("Incomplete package entry: " + rel);
                                }
                                files.Add(rel);
                            }
                        }
                        done++;
                        if (done % 40 == 0 || done == total) progress((int)((long)done * 70L / total));
                        if (done % 1000 == 0) log("Extracted " + done + " / " + total + " items...");
                    }
                }
                foreach (string required in new string[] {
                    "Codex.exe", "resources/app.asar", "resources/openai-cli/bin/codex.exe",
                    "resources/jailbreaks/ojb/GPT6LUNASOFT.txt"
                })
                {
                    string full = Path.Combine(staged, required.Replace('/', Path.DirectorySeparatorChar));
                    if (!File.Exists(full) || new FileInfo(full).Length == 0)
                        throw new Exception("Install failed: payload missing or empty: " + required);
                }

                // Staging can take time. Check again immediately before any target
                // directory creation or file replacement; never terminate processes.
                log("Publishing checked application files...");
                CheckNotRunning(dest);
                foreach (string rel in directories)
                {
                    string full = PackagePath(dest, rel);
                    CheckReparsePoints(full);
                    EnsureDirectory(full, createdDirectories);
                }
                foreach (string rel in files)
                {
                    string full = PackagePath(dest, rel);
                    CheckReparsePoints(full);
                    EnsureDirectory(Path.GetDirectoryName(full), createdDirectories);
                    InstallChange change = new InstallChange { Target = full, Previous = Path.Combine(backup, rel) };
                    journal.Add(change);
                    if (File.Exists(full))
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(change.Previous));
                        File.Move(full, change.Previous);
                        change.Saved = true;
                    }
                    File.Move(Path.Combine(staged, rel), full);
                    change.Published = true;
                    progress(70 + (int)((long)journal.Count * 29L / files.Count));
                }
            }
            catch (Exception ex)
            {
                List<string> failures = new List<string>();
                for (int i = journal.Count - 1; i >= 0; i--)
                {
                    InstallChange change = journal[i];
                    try
                    {
                        if (change.Published) File.Delete(change.Target);
                        if (change.Saved) File.Move(change.Previous, change.Target);
                    }
                    catch (Exception error) { failures.Add(change.Target + ": " + error.Message); }
                }
                for (int i = createdDirectories.Count - 1; i >= 0; i--)
                {
                    try { Directory.Delete(createdDirectories[i], false); }
                    catch { } // Never delete unknown files or non-empty directories.
                }
                keepWork = failures.Count > 0;
                if (keepWork)
                    throw new Exception("Installation failed: " + ex.Message + ". Some files could not be restored. Keep recovery files at "
                        + backup + ". " + string.Join("; ", failures.ToArray()), ex);
                throw new Exception("Installation failed; previous files preserved/restored. " + ex.Message, ex);
            }
            finally
            {
                if (!keepWork)
                {
                    try { if (Directory.Exists(work)) Directory.Delete(work, true); }
                    catch (Exception error) { try { log("Note: temporary setup files remain at " + work + ": " + error.Message); } catch { } }
                }
            }
        }

        private sealed class InstallChange
        {
            public string Target, Previous;
            public bool Saved, Published;
        }

        private static string PackagePath(string root, string relative)
        {
            string full = Path.GetFullPath(Path.Combine(root, relative));
            if (!full.StartsWith(root.TrimEnd('\\', '/') + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new Exception("Invalid package path");
            return full;
        }

        private static void CheckProfilePath(string path, string[] protectedRoots)
        {
            foreach (string folder in protectedRoots)
                if (path.Equals(folder, StringComparison.OrdinalIgnoreCase)
                    || path.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new Exception("Choose an installation folder outside your Zodex profile.");
        }

        private static void CheckReparsePoints(string path)
        {
            for (string current = path; !string.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
                if ((Directory.Exists(current) || File.Exists(current))
                    && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    throw new Exception("Setup cannot install through a symbolic link or junction: " + current);
        }

        private static void EnsureDirectory(string path, List<string> created)
        {
            if (Directory.Exists(path)) return;
            if (string.IsNullOrEmpty(path)) throw new IOException("No accessible installation directory");
            EnsureDirectory(Path.GetDirectoryName(path), created);
            Directory.CreateDirectory(path);
            created.Add(path);
        }

        private static void CheckNotRunning(string target)
        {
            string prefix = target.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            foreach (string name in new string[] { "Codex", "Zodex" })
                foreach (Process process in Process.GetProcessesByName(name))
                    using (process)
                    {
                        string image;
                        try { image = process.MainModule.FileName; }
                        catch
                        {
                            if (process.HasExited) continue;
                            throw new Exception("Cannot verify a running " + name + " process. Close Zodex/Codex and its tasks before installing.");
                        }
                        if (Path.GetFullPath(image).StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                            throw new Exception("Zodex/Codex is running from this installation. Close it and its tasks before installing.");
                    }
        }

        public static void CreateDesktopShortcut(string target)
        {
            string dest = Path.GetFullPath(target.Trim().Trim('"'));
            string exe = Path.Combine(dest, "Codex.exe");
            string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Zodex Desktop.lnk");
            CreateShortcut(desktop, exe, dest, Path.Combine(dest, "resources", "codex-tray.ico"), "Zodex Desktop");
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string workDir, string iconPath, string desc)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) throw new Exception("WScript.Shell unavailable");
            object shell = Activator.CreateInstance(shellType);
            try
            {
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { desc });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                if (Marshal.IsComObject(shortcut)) Marshal.FinalReleaseComObject(shortcut);
            }
            finally
            {
                if (Marshal.IsComObject(shell)) Marshal.FinalReleaseComObject(shell);
            }
        }
    }
}
