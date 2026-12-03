package app.relay.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/*
 * Transfers between two accounts through the same /api/v1/actions operations Relay web uses: create_transfer and
 * update_transfer (which changes both legs at once).
 */

@Serializable data class CreatedTransfer(val id: String)

/**
 * `create_transfer`. [idempotencyKey] is the draft's, so a retried submission never records the transfer twice.
 * Into a household account, a transfer from a member's own account is their contribution unless
 * `household_contribution` is false.
 */
suspend fun RelayRepository.createTransfer(args: JsonObject, idempotencyKey: String): CreatedTransfer =
    json.decodeFromString(action("create_transfer", *args.entries.map { it.key to it.value }.toTypedArray(),
        "idempotency_key" to value(idempotencyKey)))

/** `update_transfer`: the amount (positive, in the source currency) and notes apply to both legs. */
suspend fun RelayRepository.updateTransfer(transferId: String, vararg changes: Pair<String, JsonElement>) {
    action("update_transfer", "transfer_id" to value(transferId), *changes,
        "idempotency_key" to value(java.util.UUID.randomUUID().toString()))
}
