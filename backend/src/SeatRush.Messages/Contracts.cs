using System.Text.Json;
using System.Text.Json.Serialization;

namespace SeatRush.Messages;

public enum PaymentAction { Charge, Refund }

public enum PaymentScenario { Approve, Decline, Repeat, Late, Silent }

public enum PaymentOutcome { Approved, Declined, Refunded }

public sealed record PaymentRequest(
    Guid PaymentId, PaymentAction Action, int AmountCents, PaymentScenario Scenario, DateTime SeatsHeldUntil);

public sealed record PaymentAnswer(Guid PaymentId, PaymentOutcome Outcome);

public static class Queues
{
    public const string PaymentRequests = "payment-requests";
    public const string PaymentAnswers = "payment-answers";

    public static string Refused(string queue) => $"{queue}-refused";
}

public static class MessageJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower, false) }
    };
}
