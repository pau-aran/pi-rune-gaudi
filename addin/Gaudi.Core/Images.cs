using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Gaudi;

/// <summary>An image AutoCAD drew, as in docs/protocol.md.</summary>
public sealed record Image(string Id, string Url, double[] Window, int Width, int Height);

public sealed partial class Server
{
    const int MaxImages = 100;
    const int ImageWidth = 1024;

    /// <summary>The newest images, oldest first. Guarded by <see cref="gate"/>.</summary>
    readonly LinkedList<(Image Image, byte[] Png)> images = new();
    int lastImage;

    /// <summary>Draws <paramref name="wanted"/> (grown to the image's shape) and keeps it. Call on AutoCAD's thread.</summary>
    (Image Image, byte[] Png) Draw(double[] wanted, int width)
    {
        var (window, height) = Fit(wanted, width);
        var png = cad.Snapshot(window, width, height);
        lock (gate)
        {
            var id = $"img-{++lastImage}";
            var image = new Image(id, ImageUrl(id, DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds()), window, width, height);
            images.AddLast((image, png));
            if (images.Count > MaxImages) images.RemoveFirst();
            return (image, png);
        }
    }

    /// <summary>Like <see cref="Draw"/>, but null when AutoCAD cannot draw it: images never fail an edit.</summary>
    Image? TryDraw(double[]? window)
    {
        if (window == null) return null;
        try { return Draw(window, ImageWidth).Image; }
        catch (Exception) { return null; }
    }

    string ImageUrl(string id, long exp) => $"http://127.0.0.1:{Port}/v1/images/{id}?exp={exp}&sig={Sign(id, exp)}";

    /// <summary>HMAC-SHA256 of <c>id:exp</c> keyed with the token, in lowercase hex.</summary>
    string Sign(string id, long exp) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Token), Encoding.UTF8.GetBytes($"{id}:{exp}"))).ToLowerInvariant();

    /// <summary><c>GET /v1/images/&lt;id&gt;</c>: the PNG, for a valid signature that has not expired.</summary>
    byte[] ImagePng(string id, string? exp, string? sig)
    {
        if (!long.TryParse(exp, NumberStyles.None, CultureInfo.InvariantCulture, out var expires) || sig == null
            || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(sig.ToLowerInvariant()), Encoding.ASCII.GetBytes(Sign(id, expires)))
            || expires < DateTimeOffset.UtcNow.ToUnixTimeSeconds())
            throw new ApiError("unauthorized", "bad or expired image signature");
        lock (gate)
            return images.FirstOrDefault(i => i.Image.Id == id).Png ?? throw new ApiError("not_found", $"no image {id}");
    }
}
