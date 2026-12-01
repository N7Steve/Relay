package app.relay.android.data

import app.relay.android.ui.editLabel
import app.relay.android.ui.lockHint
import app.relay.android.ui.movementLabel
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server decides what a movement lets change (Transaction::EditPolicy); the app offers exactly that, as the web. */
class TransactionLockTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Test fun theMortgageInstalmentOffersOnlyNotesAndTags() {
        val instalment = json.decodeFromString<Transaction>("""
            {"id":"t1","date":"2026-12-12","name":"Cuota hipoteca","amount_cents":54356,"signed_amount_cents":-54356,"currency":"EUR",
             "kind":"loan_payment","transfer":{"id":"x","other_account":{"id":"l1","name":"Hipoteca","account_type":"loan"}},
             "editable_fields":["notes","tag_ids"],"deletable":false,"locked_by":"loan_contract"}
        """.trimIndent())
        assertEquals("loan_contract", instalment.lockedBy)
        assertFalse(instalment.deletable)
        assertEquals(listOf("notes", "tag_ids"), instalment.editorFields)
        assertEquals("Notas y etiquetas", editLabel(instalment.editorFields))
        assertTrue(lockHint(instalment)!!.startsWith("Movimiento del contrato del préstamo"))
    }

    @Test fun postedInterestIsItsOwnKindAndNeverAnExpense() {
        val interest = Transaction(id = "i", date = "2026-12-12", currency = "EUR", signedAmountCents = -19_200, kind = "loan_interest",
            editableFields = listOf("notes", "tag_ids"), lockedBy = "loan_contract")
        assertEquals(MovementType.Interest, interest.type)
        assertFalse(interest.type.ordinary)
        assertFalse(interest.countsInCategoryTotals)
        assertEquals("Intereses", movementLabel(interest))
        assertTrue(lockHint(interest)!!.startsWith("Intereses que calcula el préstamo"))
    }

    @Test fun transfersAreNotCategorizedFromTheAppAsOnTheWeb() {
        val transfer = Transaction(id = "t", date = "2026-12-01", currency = "EUR", kind = "funds_movement", transfer = TransferRef("x"),
            editableFields = listOf("notes", "tag_ids", "category_id", "name"), deletable = true)
        assertEquals(listOf("notes", "tag_ids", "name"), transfer.editorFields)
        assertEquals("Editar movimiento", editLabel(transfer.editorFields))
        assertNull(lockHint(transfer))
    }

    @Test fun aContributionIsNamedByRelay() {
        val contribution = Transaction(id = "c", date = "2026-12-02", currency = "EUR", signedAmountCents = 30_000, kind = "funds_movement",
            transfer = TransferRef("x"), editableFields = listOf("notes", "tag_ids"), deletable = true, lockedBy = "household_contribution")
        assertTrue(contribution.isHouseholdContribution)
        assertEquals("Aportación al hogar", movementLabel(contribution))
        assertEquals("Editar notas", editLabel(listOf("notes")))
    }
}
