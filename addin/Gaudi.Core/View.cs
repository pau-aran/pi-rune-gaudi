namespace Gaudi;

public sealed partial class Server
{
    const int MaxPixels = 4096;

    Task<object> Show(ShowBody s)
    {
        var handles = Check.Required(s.Handles, "handles");
        Check.Handles(handles, "handles");
        return Run<object>(() =>
        {
            cad.Show(handles, s.Zoom, s.Highlight);
            return new { };
        });
    }

    Task<object> Snapshot(SnapshotBody s)
    {
        Check.Box(s.Window, "window");
        if (s.Window is { } w && (w[0] == w[2] || w[1] == w[3])) throw ApiError.Invalid("window", "must have an area");
        if (s.Width < 1 || s.Width > MaxPixels) throw ApiError.Invalid("width", $"1 to {MaxPixels}");
        return Run<object>(() =>
        {
            var wanted = s.Window ?? Pad(Extents(cad.Entities()) ?? throw ApiError.Invalid("window", "the drawing is empty: give a window"));
            var (window, height) = Fit(wanted, s.Width);
            return new { mime = "image/png", data = Convert.ToBase64String(cad.Snapshot(window, s.Width, height)), window };
        });
    }

    /// <summary>Extents with a margin, so that nothing sits on the border and a single point still has an area.</summary>
    static double[] Pad(double[] b)
    {
        var margin = Math.Max(Math.Max(b[2] - b[0], b[3] - b[1]) * 0.05, 1);
        return [b[0] - margin, b[1] - margin, b[2] + margin, b[3] + margin];
    }

    /// <summary>
    /// The image height for <paramref name="width"/>, at most <see cref="MaxPixels"/>, and the window grown about its centre
    /// to the image's aspect ratio, so that all of <paramref name="w"/> stays in view.
    /// </summary>
    internal static (double[] Window, int Height) Fit(double[] w, int width)
    {
        double dx = w[2] - w[0], dy = w[3] - w[1], cx = (w[0] + w[2]) / 2, cy = (w[1] + w[3]) / 2;
        var height = (int)Math.Clamp(Math.Round(width * dy / dx), 1, MaxPixels);
        var aspect = (double)width / height;
        if (dx / dy < aspect) dx = dy * aspect;
        else dy = dx / aspect;
        return ([cx - dx / 2, cy - dy / 2, cx + dx / 2, cy + dy / 2], height);
    }
}
