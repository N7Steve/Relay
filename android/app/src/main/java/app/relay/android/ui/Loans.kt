package app.relay.android.ui

import app.relay.android.data.LoanDetail
import app.relay.android.data.LoanInterestEntries
import app.relay.android.data.LoanListItem
import app.relay.android.data.LoanScenario
import app.relay.android.data.RelayRepository
import app.relay.android.data.ScenarioForm
import app.relay.android.data.loanInterestEntries
import app.relay.android.data.loanScenario
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class LoansState(
    /** null until the list has loaded once. */
    val list: List<LoanListItem>? = null,
    val details: Map<String, LoanDetail> = emptyMap(),
    val loading: Boolean = false,
    val refreshing: Boolean = false,
    val error: String? = null,
    val loadingDetails: Set<String> = emptySet(),
    val detailErrors: Map<String, String> = emptyMap(),
    val fetchedAt: Long = 0,
    /** A write just went through ("Tramo guardado"); the screen shows it briefly. */
    val notice: String? = null,
    /** Bumped per loan after each write, for the parts that load on their own (interest, simulator). */
    val versions: Map<String, Int> = emptyMap(),
    /** A loan another section asked to open; LoansScreen shows it and clears the request. */
    val requestedId: String? = null,
)

/**
 * The loans section: the list of loans and each loan's detail, fetched when the section opens and kept in memory
 * while the app runs. Figures move at most once a day (an instalment, a revision), so an open section older than
 * [STALE_AFTER] reloads quietly; pulling down always does. Writes to the contract run here (outliving the sheet
 * that started them) and reload the loan and the list afterwards.
 */
class Loans(
    private val scope: CoroutineScope,
    private val repository: RelayRepository,
    private val describe: (Throwable) -> String,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val mutable = MutableStateFlow(LoansState())
    val state: StateFlow<LoansState> = mutable.asStateFlow()
    private var listJob: Job? = null
    private val detailJobs = mutableMapOf<String, Job>()

    fun open() {
        val state = mutable.value
        if (listJob?.isActive == true) return
        if (state.list != null && clock() - state.fetchedAt < STALE_AFTER) return
        if (state.list != null) mutable.update { it.copy(details = emptyMap()) }
        loadList(refreshing = state.list != null)
    }

    fun openDetail(accountId: String) {
        val state = mutable.value
        if (accountId in state.details || detailJobs[accountId]?.isActive == true) return
        loadDetail(accountId)
    }

    /** Pull to refresh: the list, and the loan on screen if there is one. */
    fun refresh(accountId: String? = null) {
        // The loan on screen keeps its figures until the new ones arrive; the others reload when opened.
        mutable.update { state -> state.copy(details = state.details.filterKeys { it == accountId }) }
        loadList(refreshing = true)
        accountId?.let(::loadDetail)
    }

    fun retry() { mutable.update { it.copy(error = null) }; loadList(refreshing = false) }

    fun retryDetail(accountId: String) = loadDetail(accountId)

    /** Opens [accountId] the next time the loans section shows (e.g. from the household page). */
    fun show(accountId: String) {
        mutable.update { it.copy(requestedId = accountId) }
        open()
    }

    fun clearRequest() { mutable.update { it.copy(requestedId = null) } }

    fun clearNotice() { mutable.update { it.copy(notice = null) } }

    fun clear() {
        listJob?.cancel()
        detailJobs.values.forEach(Job::cancel)
        detailJobs.clear()
        mutable.value = LoansState()
    }

    /**
     * Runs one change to a loan's contract. [onDone] receives null on success (after which the loan and the list reload
     * and [notice] is shown) or the error to show in the form.
     */
    fun write(accountId: String, notice: String, onDone: (String?) -> Unit = {}, action: suspend RelayRepository.() -> Unit) {
        scope.launch {
            try {
                repository.action()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                onDone(describe(error))
                return@launch
            }
            mutable.update { it.copy(notice = notice) }
            onDone(null)
            loadDetail(accountId, bump = true)
            loadList(refreshing = false, quiet = true)
        }
    }

    suspend fun interestEntries(accountId: String): LoanInterestEntries = repository.loanInterestEntries(accountId)

    suspend fun scenario(accountId: String, form: ScenarioForm): LoanScenario = repository.loanScenario(accountId, form)

    private fun loadList(refreshing: Boolean, quiet: Boolean = false) {
        listJob?.cancel()
        if (!quiet) mutable.update { it.copy(loading = true, refreshing = refreshing, error = null) }
        listJob = scope.launch {
            try {
                val loans = repository.loans().loans
                mutable.update { state ->
                    val ids = loans.map { it.account.id }.toSet()
                    state.copy(list = loans, details = state.details.filterKeys { it in ids }, loading = false, refreshing = false,
                        error = null, fetchedAt = clock())
                }
                // With a single loan the section opens straight on its detail.
                loans.singleOrNull()?.let { openDetail(it.account.id) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                if (quiet) mutable.update { it.copy(loading = false, refreshing = false) }
                else mutable.update { it.copy(loading = false, refreshing = false, error = describe(error)) }
            }
        }
    }

    private fun loadDetail(accountId: String, bump: Boolean = false) {
        detailJobs[accountId]?.cancel()
        mutable.update { it.copy(loadingDetails = it.loadingDetails + accountId, detailErrors = it.detailErrors - accountId) }
        detailJobs[accountId] = scope.launch {
            try {
                val detail = repository.loan(accountId)
                mutable.update {
                    it.copy(
                        details = it.details + (accountId to detail), loadingDetails = it.loadingDetails - accountId,
                        versions = if (bump) it.versions + (accountId to (it.versions[accountId] ?: 0) + 1) else it.versions,
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                mutable.update {
                    it.copy(loadingDetails = it.loadingDetails - accountId, detailErrors = it.detailErrors + (accountId to describe(error)))
                }
            }
        }
    }

    private companion object {
        const val STALE_AFTER = 10 * 60 * 1000L
    }
}
