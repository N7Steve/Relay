package app.relay.android.ui

import app.relay.android.data.CategoryOption
import app.relay.android.data.HouseholdCandidate
import app.relay.android.data.HouseholdContribution
import app.relay.android.data.HouseholdMemberRef
import app.relay.android.data.HouseholdOverview
import app.relay.android.data.HouseholdReport
import app.relay.android.data.RelayRepository
import app.relay.android.data.declineContribution
import app.relay.android.data.householdCandidates
import app.relay.android.data.householdContributions
import app.relay.android.data.householdOverview
import app.relay.android.data.householdReport
import app.relay.android.data.householdSetup
import app.relay.android.data.recordContribution
import app.relay.android.data.recordSuggestedContributions
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class HouseholdState(
    /** First day of the month shown; null until the section opens. */
    val month: LocalDate? = null,
    /** The household account picked by the user; null lets the server choose (the first one). */
    val selected: String? = null,
    val overview: HouseholdOverview? = null,
    val report: HouseholdReport? = null,
    val members: List<HouseholdMemberRef> = emptyList(),
    val contributions: List<HouseholdContribution>? = null,
    val candidates: List<HouseholdCandidate>? = null,
    val categories: Map<String, CategoryOption> = emptyMap(),
    val loading: Boolean = false,
    val refreshing: Boolean = false,
    val error: String? = null,
    /** A write is in flight. */
    val busy: Boolean = false,
    val notice: String? = null,
) {
    val accountId get() = overview?.accountId
    val canWrite get() = overview?.selected?.writable == true
    val isCurrentMonth get() = month != null && month == LocalDate.now().withDayOfMonth(1)
}

/**
 * The Hogar section, as Relay web's household page: joint wealth, each member's place in the common fund and the
 * selected household account's month (report, contributions, inflows to review). Calendar months, as the web.
 */
class HouseholdHub(
    private val scope: CoroutineScope,
    private val repository: RelayRepository,
    private val describe: (Throwable) -> String,
    private val today: () -> LocalDate = LocalDate::now,
) {
    private val mutable = MutableStateFlow(HouseholdState())
    val state: StateFlow<HouseholdState> = mutable.asStateFlow()
    private var job: Job? = null

    fun open() {
        val state = mutable.value
        if (state.month != null && (state.overview != null || job?.isActive == true)) return
        mutable.update { it.copy(month = it.month ?: today().withDayOfMonth(1)) }
        load(keep = false)
    }

    fun refresh() {
        if (mutable.value.month == null) return
        mutable.update { it.copy(refreshing = true) }
        load(keep = true)
    }
    fun retry() = load(keep = false)
    fun previous() = changeMonth(-1)
    fun next() { if (!mutable.value.isCurrentMonth) changeMonth(1) }
    fun goToCurrent() { mutable.update { it.copy(month = today().withDayOfMonth(1), notice = null) }; load(keep = false) }

    fun select(accountId: String) {
        if (accountId == mutable.value.accountId) return
        mutable.update { it.copy(selected = accountId, notice = null) }
        load(keep = false)
    }

    fun dismissNotice() = mutable.update { it.copy(notice = null) }

    fun clear() { job?.cancel(); mutable.value = HouseholdState() }

    /** Records every inflow of the month whose contributor is unambiguous. */
    fun recordSuggested() = write { id, start, end ->
        val count = repository.recordSuggestedContributions(id, start, end)
        when (count) { 0 -> "No había aportaciones claras que registrar."; 1 -> "Se ha registrado 1 aportación."; else -> "Se han registrado $count aportaciones." }
    }

    fun record(candidate: HouseholdCandidate, contributorId: String) = write { _, _, _ ->
        repository.recordContribution(candidate.transactionId, contributorId)
        "Aportación registrada."
    }

    /** Stops counting a contribution; the movement stays and Relay will not record it again on its own. */
    fun decline(contribution: HouseholdContribution) = write { _, _, _ ->
        repository.declineContribution(contribution.transactionId)
        "La entrada ya no cuenta como aportación."
    }

    private fun write(action: suspend (String, LocalDate, LocalDate) -> String) {
        val state = mutable.value
        val id = state.accountId ?: return
        val month = state.month ?: return
        if (state.busy) return
        mutable.update { it.copy(busy = true, error = null, notice = null) }
        scope.launch {
            try {
                val message = action(id, month, month.plusMonths(1).minusDays(1))
                mutable.update { it.copy(busy = false, notice = message) }
                load(keep = true)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                mutable.update { it.copy(busy = false, error = describe(error)) }
            }
        }
    }

    private fun changeMonth(delta: Long) {
        val month = mutable.value.month ?: return
        mutable.update { it.copy(month = month.plusMonths(delta), notice = null) }
        load(keep = false)
    }

    /** A new account or month starts from skeletons; a refresh or a write keeps the figures on screen. */
    private fun load(keep: Boolean) {
        job?.cancel()
        val request = mutable.value
        val month = request.month ?: return
        val end = month.plusMonths(1).minusDays(1)
        mutable.update {
            if (keep) it.copy(loading = true, error = null)
            else it.copy(loading = true, error = null, report = null, contributions = null, candidates = null,
                overview = it.overview?.takeIf { shown -> request.selected == null || shown.accountId == request.selected })
        }
        job = scope.launch {
            try {
                val overview = repository.householdOverview(request.selected, month, end)
                mutable.update { it.copy(overview = overview) }
                val id = overview.accountId
                if (id == null) {
                    mutable.update { it.copy(loading = false, refreshing = false) }
                    return@launch
                }
                coroutineScope {
                    val report = async { runCatching { repository.householdReport(id, month, end) } }
                    val setup = async { runCatching { repository.householdSetup(id) } }
                    val contributions = async { runCatching { repository.householdContributions(id, month, end) } }
                    val candidates = async { runCatching { repository.householdCandidates(id, month, end) } }
                    val categories = if (mutable.value.categories.isEmpty()) async { runCatching { repository.categories() } } else null
                    val results = listOf(report.await(), setup.await(), contributions.await(), candidates.await())
                    val failure = results.firstNotNullOfOrNull { it.exceptionOrNull() }?.takeUnless { it is CancellationException }
                    val looks = categories?.await()?.getOrNull()
                    mutable.update { state ->
                        state.copy(
                            report = report.await().getOrNull(),
                            members = setup.await().getOrNull()?.members ?: state.members,
                            contributions = contributions.await().getOrNull() ?: emptyList(),
                            candidates = candidates.await().getOrNull() ?: emptyList(),
                            categories = looks?.associateBy { it.id } ?: state.categories,
                            loading = false, refreshing = false,
                            error = failure?.let(describe),
                        )
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                mutable.update { it.copy(loading = false, refreshing = false, error = describe(error)) }
            }
        }
    }
}
