package app.relay.android.ui

import app.relay.android.data.Account
import app.relay.android.data.AccountCapabilities
import app.relay.android.data.AccountOwner
import app.relay.android.data.AccountRef
import app.relay.android.data.HouseholdMemberRef
import app.relay.android.data.HouseholdSetup
import app.relay.android.data.Transaction
import app.relay.android.data.TransferRef
import app.relay.android.data.User
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TransferFormTest {
    private val me = User(id = "u1", email = "esteban@example.com", firstName = "Esteban ", lastName = "Méndez")
    private val home = HouseholdSetup("h1", listOf(HouseholdMemberRef("u1", "Esteban Méndez"), HouseholdMemberRef("u2", "Daniel Pérez")))

    private fun account(id: String, owner: String? = "u1", household: Boolean = false, currency: String = "EUR", write: Boolean = true) =
        Account(id = id, name = id, currency = currency, household = household, capabilities = AccountCapabilities(write = write),
            owner = owner?.let { AccountOwner(it, it) })

    @Test fun namesTheContributionAfterTheContributor() {
        assertEquals("Aportación · Esteban", contributionName(HouseholdMemberRef("u1", "Esteban Méndez"), me))
        assertEquals("Aportación · esteban", contributionName(HouseholdMemberRef("u1", "x"), me.copy(firstName = null, lastName = null)))
        assertEquals("Aportación · Daniel", contributionName(HouseholdMemberRef("u2", "Daniel Pérez"), me))
    }

    @Test fun aTransferIntoTheHouseholdFromAMembersAccountIsAContribution() {
        assertEquals("u1", householdContributor(account("own"), home, "h1")?.userId)
        assertNull(householdContributor(account("own"), home, "other"))
        assertNull(householdContributor(account("stranger", owner = "u9"), home, "h1"))
        assertNull(householdContributor(account("h2", household = true), home, "h1"))
    }

    @Test fun archivedAccountsAreNotOffered() {
        val open = account("a").copy(accountType = "depository")
        val archived = account("b").copy(accountType = "depository", archived = true)
        assertEquals(listOf(open), creatableAccounts(listOf(open, archived)))
        assertEquals(listOf(open), transferAccounts(listOf(archived, open)))
        assertFalse(archived.listed)
        // A movement already there can still be corrected.
        val transfer = Transaction(id = "t", name = "Ahorro", date = "2026-12-03", currency = "EUR",
            account = AccountRef("a", "A"), transfer = TransferRef("tr", AccountRef("b", "B")))
        assertTrue(transferAmountEditable(transfer, listOf(open, archived)))
    }

    @Test fun aDoneTransfersAmountChangesBetweenWritableAccountsInOneCurrency() {
        val transfer = Transaction(id = "t", name = "Ahorro", date = "2026-12-03", currency = "EUR",
            account = AccountRef("a", "A"), transfer = TransferRef("tr", AccountRef("b", "B")))
        assertTrue(transferAmountEditable(transfer, listOf(account("a"), account("b"))))
        assertFalse(transferAmountEditable(transfer, listOf(account("a"), account("b", write = false))))
        assertFalse(transferAmountEditable(transfer, listOf(account("a"), account("b", currency = "USD"))))
        assertFalse(transferAmountEditable(transfer, listOf(account("a"))))
        assertTrue(transferAmountEditable(transfer.copy(lockedBy = "scheduled"), listOf(account("a"), account("b"))))
        assertFalse(transferAmountEditable(transfer.copy(lockedBy = "loan_contract"), listOf(account("a"), account("b"))))
        assertFalse(transferAmountEditable(transfer.copy(transfer = null), listOf(account("a"), account("b"))))
    }
}
